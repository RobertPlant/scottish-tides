// A lightweight, fully-offline locator map. No map tiles: a schematic coastline
// (mainland + major islands) is drawn from hand-traced lat/lon polygons, with
// station pins (round) and/or tidal-race markers (numbered diamonds) projected
// on top. An equirectangular projection with longitude scaled by cos(latitude)
// keeps Scotland from looking squashed. Pinch / drag (or the +/- buttons) to
// zoom - useful for the tightly-clustered Argyll races. Decorative, not for
// navigation.

import { type ComponentRef, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, G, Path, Polygon, Rect, Text as SvgText } from 'react-native-svg';

import coastRings from '@/assets/data/scotland-coast.json';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { usePalette } from '@/hooks/use-theme-color';
import { clampMapView, findNearestMarker, type MapView, type Point, zoomMapView } from '@/lib/map-view';
import type { Station } from '@/lib/stations';

/** A tidal-race marker: shown as a numbered diamond, tied to a numbered list. */
interface StreamMarker {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

type Props = {
  stations: Station[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** Tidal races to overlay, drawn as numbered diamonds (1-based, in order). */
  streams: StreamMarker[];
  onSelectStream: (id: string) => void;
};

type Palette = ReturnType<typeof usePalette>;

type MapColors = { sea: string; land: string; coast: string; halo: string };

type Projection = { sx: (lon: number) => number; sy: (lat: number) => number };

type HitTargets = Projection & Pick<Props, 'stations' | 'streams' | 'onSelect' | 'onSelectStream'>;

type ZoomAround = (factor: number, focal: Point) => void;

// Real coastline: Natural Earth 10m (via world-atlas), GB clipped to the Scotland
// bounding box below, decimated. See tools - regenerate if the box changes.
const COAST = coastRings as [number, number][][];

const LON0 = -8.2;
const LON1 = -0.5;
const LAT0 = 54.4;
const LAT1 = 61.0;
const MID_LAT = (LAT0 + LAT1) / 2;
const LON_SCALE = Math.cos((MID_LAT * Math.PI) / 180);
// Undistorted aspect: 1° lat ≈ 111 km, 1° lon ≈ 111·cos(lat) km.
const ASPECT = (LAT1 - LAT0) / ((LON1 - LON0) * LON_SCALE);

// Tap slop for marker hit-testing (px). Roughly a fingertip, and wider than
// the largest marker so the pins aren't fiddly on a phone.
const HIT_RADIUS = 18;

// Vertical label nudges (px) for stations whose labels would otherwise collide.
const LABEL_DY: Record<string, number> = {
  kinlochbervie: -7, // raise (it sits just W of and level with Wick)
  wick: 9, // drop below the pin line
};

const RACE_MARKER_RADIUS = 9;

const getBaseX = (lon: number, width: number) => ((lon - LON0) / (LON1 - LON0)) * width;

const getBaseY = (lat: number, height: number) => (1 - (lat - LAT0) / (LAT1 - LAT0)) * height;

const buildProjection = (width: number, height: number, view: MapView): Projection => ({
  sx: lon => getBaseX(lon, width) * view.k + view.x,
  sy: lat => getBaseY(lat, height) * view.k + view.y,
});

const buildRingPath = (ring: [number, number][], width: number, height: number) =>
  `${ring
    .map(
      ([lon, lat], vertex) =>
        `${vertex === 0 ? 'M' : 'L'} ${getBaseX(lon, width).toFixed(1)} ${getBaseY(lat, height).toFixed(1)}`,
    )
    .join(' ')} Z`;

// Nearest marker within a finger's width wins; races are drawn on top of
// the station pins, so they get first refusal where the two overlap.
const selectMarkerAt = (targets: HitTargets, point: Point) => {
  const getPosition = (marker: { lat: number; lon: number }) => ({
    x: targets.sx(marker.lon),
    y: targets.sy(marker.lat),
  });
  const race = findNearestMarker(targets.streams, getPosition, point, HIT_RADIUS);
  if (race) {
    targets.onSelectStream(race.id);
    return;
  }

  const station = findNearestMarker(targets.stations, getPosition, point, HIT_RADIUS);
  if (station) {
    targets.onSelect(station.id);
  }
};

const useMapColors = (palette: Palette): MapColors => {
  const isDark = useColorScheme() === 'dark';

  return {
    sea: isDark ? '#0a1c29' : '#d8e7f0',
    land: isDark ? '#16302a' : '#cdd9cb',
    coast: isDark ? '#2c4a44' : '#9fb09c',
    halo: palette.background, // label casing: contrast against the surface
  };
};

// Zoom/pan. screen = base·k + (x, y); base is the un-zoomed projection.
const useMapView = () => {
  const [width, setWidth] = useState(0);
  const [view, setViewState] = useState<MapView>({ k: 1, x: 0, y: 0 });
  const sizeRef = useRef({ w: 0, h: 0 });
  const viewRef = useRef(view);

  const onLayout = (event: LayoutChangeEvent) => {
    const w = event.nativeEvent.layout.width;
    sizeRef.current = { w, h: w * ASPECT };
    setWidth(w);
  };
  const setView = useCallback((next: MapView) => {
    const clamped = clampMapView(next, sizeRef.current);
    viewRef.current = clamped;
    setViewState(clamped);
  }, []);
  const zoomAround = useCallback(
    (factor: number, focal: Point) => setView(zoomMapView(viewRef.current, factor, focal)),
    [setView],
  );

  return { width, height: width * ASPECT, view, viewRef, setView, zoomAround, onLayout };
};

// Scroll-wheel / trackpad zoom on web. View props don't forward onWheel, so
// attach a non-passive DOM listener to the frame element and zoom around the
// cursor, preventing the page from scrolling while pointing at the map.
const useWheelZoom = (frameRef: RefObject<ComponentRef<typeof View> | null>, zoomAround: ZoomAround) => {
  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }
    const element = frameRef.current as unknown as HTMLElement | null;
    if (!element) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomAround(Math.exp(-event.deltaY * 0.0015), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [frameRef, zoomAround]);
};

// Taps are hit-tested in selectMarkerAt rather than via `onPress` on the SVG shapes:
// react-native-svg's web shim spreads responder props onto the DOM node, which React
// logs as unknown event handlers, and a 5 px circle is no finger target. The ref
// keeps the latest projection so the gesture can be built once.
const useMapGesture = (
  viewRef: RefObject<MapView>,
  setView: (view: MapView) => void,
  targetsRef: RefObject<HitTargets | null>,
  zoom: number,
) => {
  // an unzoomed map has nowhere to pan, so a drag on it scrolls the screen instead
  const isZoomed = zoom > 1;
  const start = useRef<MapView & { focal: Point }>({ k: 1, x: 0, y: 0, focal: { x: 0, y: 0 } });

  /* eslint-disable react-hooks/refs -- gesture callbacks, not render code: they run on
     touch and read the live view out of a ref, so the gesture isn't rebuilt every frame. */
  return useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(isZoomed)
      .minDistance(8)
      .runOnJS(true)
      .onStart(() => {
        start.current = { ...viewRef.current, focal: { x: 0, y: 0 } };
      })
      .onUpdate(event => {
        const { k, x, y } = start.current;
        setView({ k, x: x + event.translationX, y: y + event.translationY });
      });
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart(event => {
        start.current = { ...viewRef.current, focal: { x: event.focalX, y: event.focalY } };
      })
      .onUpdate(event => setView(zoomMapView(start.current, event.scale, start.current.focal)));
    const tap = Gesture.Tap()
      .runOnJS(true)
      .onEnd(event => {
        const targets = targetsRef.current;
        if (targets) {
          selectMarkerAt(targets, { x: event.x, y: event.y });
        }
      });

    return Gesture.Race(pinch, pan, tap);
  }, [viewRef, setView, targetsRef, isZoomed]);
  /* eslint-enable react-hooks/refs */
};

// The coastline is the heavy part (47 rings); it only depends on size + colour,
// not on the live zoom (which is just a transform on the wrapping <G>).
const useCoastPaths = (width: number, colors: MapColors) => {
  const { land, coast } = colors;

  return useMemo(() => {
    if (width === 0) {
      return null;
    }

    const height = width * ASPECT;
    // Keyed by first vertex - a build-time constant, so each ring's start point is a stable identity.
    return COAST.map(ring => (
      <Path
        key={`${ring[0][0]},${ring[0][1]}`}
        d={buildRingPath(ring, width, height)}
        fill={land}
        stroke={coast}
        strokeWidth={0.5}
      />
    ));
  }, [width, land, coast]);
};

export const ScotlandMap = ({ stations, selectedId, onSelect, streams, onSelectStream }: Props) => {
  const palette = usePalette();
  const colors = useMapColors(palette);
  const { width, height, view, viewRef, setView, zoomAround, onLayout } = useMapView();
  const frameRef = useRef<ComponentRef<typeof View>>(null);
  const targetsRef = useRef<HitTargets | null>(null);
  const gesture = useMapGesture(viewRef, setView, targetsRef, view.k);
  const coastPaths = useCoastPaths(width, colors);
  const projection = buildProjection(width, height, view);
  useWheelZoom(frameRef, zoomAround);

  // Published after paint rather than during render (a render must stay pure);
  // the tap handler can only fire once the user has seen the frame anyway.
  useEffect(() => {
    targetsRef.current = { stations, streams, ...projection, onSelect, onSelectStream };
  });

  return (
    <View
      ref={frameRef}
      style={[styles.frame, { borderColor: palette.border, backgroundColor: colors.sea }]}
      onLayout={onLayout}
    >
      {width > 0 && (
        <GestureDetector gesture={gesture}>
          {/* A View, not the Svg directly: gesture-handler hands its touch props to its child, and
              react-native-svg forwards unknown ones onto the DOM <svg>, which React warns about. */}
          <View
            style={{ width, height }}
            accessible
            role="img"
            aria-label="Map of tide stations and tidal streams. Every one is also listed below."
          >
            <Svg width={width} height={height}>
              <Rect x={0} y={0} width={width} height={height} fill={colors.sea} />
              <G transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>{coastPaths}</G>
              <StationPins stations={stations} selectedId={selectedId} projection={projection} palette={palette} />
              <StationLabels
                stations={stations}
                selectedId={selectedId}
                projection={projection}
                width={width}
                halo={colors.halo}
                palette={palette}
              />
              <RaceMarkers streams={streams} projection={projection} palette={palette} />
            </Svg>
          </View>
        </GestureDetector>
      )}

      <ZoomBar
        center={{ x: width / 2, y: height / 2 }}
        canReset={view.k > 1}
        zoomAround={zoomAround}
        setView={setView}
        palette={palette}
      />

      <Text style={[styles.noteText, { color: palette.muted }]}>Schematic, not for navigation</Text>
    </View>
  );
};

const StationPins = ({
  stations,
  selectedId,
  projection,
  palette,
}: {
  stations: Station[];
  selectedId: string;
  projection: Projection;
  palette: Palette;
}) =>
  stations.map(station => {
    const isSelected = station.id === selectedId;

    return (
      <Circle
        key={station.id}
        cx={projection.sx(station.lon)}
        cy={projection.sy(station.lat)}
        r={isSelected ? 8 : 5}
        fill={isSelected ? palette.accent : palette.tint}
        stroke="#ffffff"
        strokeWidth={1.5}
      />
    );
  });

const StationLabels = ({
  stations,
  selectedId,
  projection,
  width,
  halo,
  palette,
}: {
  stations: Station[];
  selectedId: string;
  projection: Projection;
  width: number;
  halo: string;
  palette: Palette;
}) =>
  stations.map(station => {
    // Flip labels near the right edge so they don't clip.
    const cx = projection.sx(station.lon);
    const isRightSide = cx > width * 0.66;
    const dy = LABEL_DY[station.id] ?? 0;
    const lx = isRightSide ? cx - 9 : cx + 9;
    const ly = projection.sy(station.lat) + 4 + dy;
    const anchor = isRightSide ? 'end' : 'start';
    const weight = station.id === selectedId ? '700' : '600';

    return (
      <G key={`${station.id}-label`}>
        {/* Halo "casing" drawn first so the glyphs read on any background. */}
        <SvgText
          x={lx}
          y={ly}
          fontSize={11}
          fontWeight={weight}
          textAnchor={anchor}
          fill={halo}
          stroke={halo}
          strokeWidth={3}
          strokeLinejoin="round"
        >
          {station.name}
        </SvgText>
        <SvgText x={lx} y={ly} fontSize={11} fontWeight={weight} textAnchor={anchor} fill={palette.text}>
          {station.name}
        </SvgText>
      </G>
    );
  });

// Numbered diamonds, tied to the numbered list below the map. A diamond (vs the
// round station pins) reads as "race / hazard".
const RaceMarkers = ({
  streams,
  projection,
  palette,
}: {
  streams: StreamMarker[];
  projection: Projection;
  palette: Palette;
}) =>
  streams.map((stream, order) => {
    const cx = projection.sx(stream.lon);
    const cy = projection.sy(stream.lat);
    const r = RACE_MARKER_RADIUS;
    const points = `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;

    return (
      <G key={`stream-${stream.id}`}>
        <Polygon points={points} fill={palette.low} stroke="#ffffff" strokeWidth={1.5} />
        <SvgText x={cx} y={cy + 4} fontSize={11} fontWeight="700" textAnchor="middle" fill="#ffffff">
          {order + 1}
        </SvgText>
      </G>
    );
  });

const ZoomBar = ({
  center,
  canReset,
  zoomAround,
  setView,
  palette,
}: {
  center: Point;
  canReset: boolean;
  zoomAround: ZoomAround;
  setView: (view: MapView) => void;
  palette: Palette;
}) => (
  <View style={styles.zoomBar}>
    <ZoomButton label="+" a11yLabel="Zoom in" onPress={() => zoomAround(1.6, center)} palette={palette} />
    <ZoomButton label="−" a11yLabel="Zoom out" onPress={() => zoomAround(1 / 1.6, center)} palette={palette} />
    {canReset ? (
      <ZoomButton label="1×" a11yLabel="Reset zoom" onPress={() => setView({ k: 1, x: 0, y: 0 })} palette={palette} />
    ) : null}
  </View>
);

function ZoomButton({
  label,
  a11yLabel,
  onPress,
  palette,
}: {
  label: string;
  /** Spoken name - the visible label is a bare glyph ("+", "−", "1×"). */
  a11yLabel: string;
  onPress: () => void;
  palette: Palette;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      style={[styles.zoomBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <Text style={[styles.zoomBtnText, { color: palette.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    padding: 0,
    // Scotland is tall and narrow (and Shetland pushes the top up to ~61°N), so
    // at full column width the map turns into a giant block on desktop. Cap it
    // and centre it - it's a locator, not a chart.
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
  },
  noteText: { position: 'absolute', right: 10, bottom: 8, fontSize: 10, pointerEvents: 'none' },
  zoomBar: { position: 'absolute', top: 8, right: 8, gap: 6, pointerEvents: 'box-none' },
  zoomBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomBtnText: { fontSize: 20, fontWeight: '700', lineHeight: 22 },
});
