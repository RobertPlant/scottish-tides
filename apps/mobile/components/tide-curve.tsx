// Tide curve for a single day: filled height-vs-time area with a height axis,
// hour ticks, high/low markers and an optional "now" line. The high/low points
// are merged into the polyline so the markers always sit exactly on the curve.
// Renders identically on web and native via react-native-svg.

import { useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { usePalette } from '@/hooks/use-theme-color';
import type { SunTimes } from '@/lib/astronomy';
import { CHART_PAD, chartFrame } from '@/lib/chart-frame';
import { formatTime } from '@/lib/datetime';
import { getAt } from '@/lib/get-at';
import { type CurveSample, getDaylight, getHeightAxis, mergeCurvePoints, sampleCurveAt } from '@/lib/tide-chart';
import type { TideEvent } from '@/lib/tides';

interface Props {
  series: { time: Date; height: number }[];
  events: TideEvent[];
  now?: Date;
  height: number;
  /** Sunrise/sunset for the day; shades the daylight hours behind the curve. */
  sun?: SunTimes;
}

type Palette = ReturnType<typeof usePalette>;

type TideGeometry = ReturnType<typeof buildTideGeometry>;

type Scrub = CurveSample & { sx: number; sy: number; time: Date };

const { left: PAD_LEFT, right: PAD_RIGHT, top: PAD_TOP } = CHART_PAD;

const DAY_FILL = '#ffcf4d'; // warm gold, theme-agnostic
const DAY_EDGE = '#e0a020'; // deeper gold for the dawn/dusk lines

const buildTideGeometry = ({ series, events, now, height, sun }: Props, width: number) => {
  const t0 = getAt(series, 0).time.getTime();
  const t1 = getAt(series, -1).time.getTime();
  const merged = mergeCurvePoints(series, events, t0, t1);
  const axis = getHeightAxis(merged);
  const frame = chartFrame(width, { t0, t1, height, now });
  const getY = (h: number) => PAD_TOP + (1 - (h - axis.yMin) / (axis.yMax - axis.yMin)) * frame.plotH;
  const baseY = getY(axis.yMin);
  const line = merged
    .map((point, vertex) => `${vertex === 0 ? 'M' : 'L'} ${frame.x(point.t).toFixed(1)} ${getY(point.h).toFixed(1)}`)
    .join(' ');
  const area = `${line} L ${frame.x(t1).toFixed(1)} ${baseY.toFixed(1)} L ${frame.x(t0).toFixed(1)} ${baseY.toFixed(1)} Z`;

  return { t0, t1, merged, ...axis, ...frame, ...getDaylight(sun, t0, t1, frame.x), getY, baseY, line, area };
};

const buildScrub = (geometry: TideGeometry, scrubT: number | null): Scrub | null => {
  if (scrubT === null) {
    return null;
  }

  const { h, rising } = sampleCurveAt(geometry.merged, scrubT);

  return { sx: geometry.x(scrubT), sy: geometry.getY(h), h, rising, time: new Date(scrubT) };
};

// gesture-handler rather than the RN responder props, which RN-Web forwards to the
// DOM node as unknown event handlers. minDistance(0) + onBegin so a plain tap
// scrubs, not just a drag.
const buildScrubGesture = (geometry: TideGeometry, width: number, setScrubT: (time: number) => void) => {
  const { t0, t1, plotW } = geometry;
  const onScrub = (touchX: number) => {
    const clampedX = Math.min(Math.max(touchX, PAD_LEFT), width - PAD_RIGHT);
    setScrubT(t0 + ((clampedX - PAD_LEFT) / plotW) * (t1 - t0));
  };

  return Gesture.Pan()
    .minDistance(0)
    .runOnJS(true)
    .onBegin(event => onScrub(event.x))
    .onUpdate(event => onScrub(event.x));
};

export const TideCurve = ({ series, events, now, height, sun }: Props) => {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const [width, setWidth] = useState(0);
  const [scrubT, setScrubT] = useState<number | null>(null);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  if (series.length < 2) {
    return <View style={{ height }} onLayout={onLayout} />;
  }

  const geometry = buildTideGeometry({ series, events, now, height, sun }, width);
  // the now marker's height and trend; `nowX` (the line position) comes from the shared frame
  const nowPoint = geometry.nowX !== null && now ? sampleCurveAt(geometry.merged, now.getTime()) : null;
  const scrub = buildScrub(geometry, scrubT);
  const scrubGesture = buildScrubGesture(geometry, width, setScrubT);

  return (
    <GestureDetector gesture={scrubGesture}>
      <View style={{ height }} onLayout={onLayout}>
        {width > 0 && (
          <View accessible role="img" aria-label="Tide height through the day. High and low waters are in the table.">
            <Svg width={width} height={height}>
              <DaylightBand geometry={geometry} isDark={isDark} />
              <HeightGrid geometry={geometry} width={width} palette={palette} />
              <HourGrid geometry={geometry} height={height} palette={palette} />
              <Path d={geometry.area} fill={palette.accent} opacity={0.16} />
              <Path d={geometry.line} stroke={palette.accent} strokeWidth={2.5} fill="none" />
              <NowMarker now={now} nowPoint={nowPoint} geometry={geometry} width={width} palette={palette} />
              <EventMarkers events={events} geometry={geometry} width={width} palette={palette} />
              {scrub && <ScrubMarker scrub={scrub} geometry={geometry} palette={palette} />}
            </Svg>
          </View>
        )}
        {scrub && <ScrubReadout scrub={scrub} width={width} palette={palette} />}
      </View>
    </GestureDetector>
  );
};

// Daylight band behind the grid, plus crisp sunrise/sunset lines so dawn and dusk
// read even near midsummer, when the band fills most of the chart.
const DaylightBand = ({ geometry, isDark }: { geometry: TideGeometry; isDark: boolean }) => {
  const { dayBand, dayEdges, plotH, baseY } = geometry;

  return (
    <>
      {dayBand && (
        <Rect
          x={dayBand.x0}
          y={PAD_TOP}
          width={Math.max(dayBand.x1 - dayBand.x0, 0)}
          height={plotH}
          fill={DAY_FILL}
          opacity={isDark ? 0.16 : 0.3}
        />
      )}
      {dayEdges.map(edgeX => (
        <Line
          key={`sun${edgeX.toFixed(0)}`}
          x1={edgeX}
          y1={PAD_TOP}
          x2={edgeX}
          y2={baseY}
          stroke={DAY_EDGE}
          strokeWidth={1.5}
          strokeDasharray="2 2"
        />
      ))}
    </>
  );
};

const HeightGrid = ({ geometry, width, palette }: { geometry: TideGeometry; width: number; palette: Palette }) =>
  geometry.yTicks.map(tick => (
    <G key={`y${tick}`}>
      <Line
        x1={PAD_LEFT}
        y1={geometry.getY(tick)}
        x2={width - PAD_RIGHT}
        y2={geometry.getY(tick)}
        stroke={palette.border}
        strokeWidth={1}
      />
      <SvgText x={PAD_LEFT - 4} y={geometry.getY(tick) + 3} fill={palette.muted} fontSize={9} textAnchor="end">
        {tick.toFixed(geometry.decimals)}
      </SvgText>
    </G>
  ));

const HourGrid = ({ geometry, height, palette }: { geometry: TideGeometry; height: number; palette: Palette }) =>
  geometry.hourTicks.map(tick => (
    <G key={`x${tick.t}`}>
      <Line
        x1={geometry.x(tick.t)}
        y1={PAD_TOP}
        x2={geometry.x(tick.t)}
        y2={geometry.baseY}
        stroke={palette.border}
        strokeWidth={1}
        opacity={0.5}
      />
      <SvgText x={geometry.x(tick.t)} y={height - 7} fill={palette.muted} fontSize={9} textAnchor="middle">
        {tick.label}
      </SvgText>
    </G>
  ));

const NowMarker = ({
  now,
  nowPoint,
  geometry,
  width,
  palette,
}: {
  now?: Date;
  nowPoint: CurveSample | null;
  geometry: TideGeometry;
  width: number;
  palette: Palette;
}) => {
  const { nowX, baseY } = geometry;

  return (
    <>
      {now && nowX !== null && (
        <Line
          x1={nowX}
          y1={PAD_TOP - 4}
          x2={nowX}
          y2={baseY}
          stroke={palette.text}
          strokeWidth={1}
          strokeDasharray="3 3"
        />
      )}
      {nowX !== null && nowPoint && <Circle cx={nowX} cy={geometry.getY(nowPoint.h)} r={4} fill={palette.text} />}
      {nowX !== null && nowPoint && <NowLevel nowX={nowX} nowPoint={nowPoint} width={width} palette={palette} />}
    </>
  );
};

// The current level at the top of the now line (today only).
const NowLevel = ({
  nowX,
  nowPoint,
  width,
  palette,
}: {
  nowX: number;
  nowPoint: CurveSample;
  width: number;
  palette: Palette;
}) => {
  const label = `${nowPoint.h.toFixed(2)} m ${nowPoint.rising ? '▲' : '▼'}`;
  const labelWidth = label.length * 6.2 + 12;
  const labelX = Math.min(Math.max(nowX - labelWidth / 2, PAD_LEFT), width - PAD_RIGHT - labelWidth);
  const color = nowPoint.rising ? palette.high : palette.low;

  return (
    <G>
      <Rect x={labelX} y={1} width={labelWidth} height={16} rx={4} fill={color} />
      <SvgText x={labelX + labelWidth / 2} y={12.5} fill="#ffffff" fontSize={10} fontWeight="700" textAnchor="middle">
        {label}
      </SvgText>
    </G>
  );
};

const EventMarkers = ({
  events,
  geometry,
  width,
  palette,
}: {
  events: TideEvent[];
  geometry: TideGeometry;
  width: number;
  palette: Palette;
}) =>
  events.map(event => {
    const eventX = geometry.x(event.time.getTime());
    const isOffChart = eventX < PAD_LEFT || eventX > width - PAD_RIGHT;
    if (isOffChart) {
      return null;
    }

    const eventY = geometry.getY(event.height);
    const isHigh = event.type === 'high';

    return (
      <G key={event.time.toISOString()}>
        <Circle cx={eventX} cy={eventY} r={3.5} fill={isHigh ? palette.high : palette.low} />
        <SvgText x={eventX} y={isHigh ? eventY - 6 : eventY + 13} fill={palette.muted} fontSize={9} textAnchor="middle">
          {formatTime(event.time)}
        </SvgText>
      </G>
    );
  });

const ScrubMarker = ({ scrub, geometry, palette }: { scrub: Scrub; geometry: TideGeometry; palette: Palette }) => (
  <G>
    <Line x1={scrub.sx} y1={PAD_TOP - 4} x2={scrub.sx} y2={geometry.baseY} stroke={palette.accent} strokeWidth={1} />
    <Circle cx={scrub.sx} cy={scrub.sy} r={4.5} fill={palette.accent} stroke={palette.surface} strokeWidth={1.5} />
  </G>
);

const ScrubReadout = ({ scrub, width, palette }: { scrub: Scrub; width: number; palette: Palette }) => {
  const left = Math.min(Math.max(scrub.sx - 52, 2), Math.max(width - 106, 2));

  return (
    <View style={[styles.readout, { left, backgroundColor: palette.tint }]}>
      <Text style={[styles.readoutText, { color: palette.background }]}>
        {formatTime(scrub.time)} · {scrub.h.toFixed(2)} m {scrub.rising ? '▲' : '▼'}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  readout: {
    position: 'absolute',
    top: 0,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    minWidth: 104,
    alignItems: 'center',
    pointerEvents: 'none',
  },
  readoutText: { fontSize: 12, fontWeight: '700' },
});
