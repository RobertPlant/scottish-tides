// Signed tidal-stream curve: flood above the zero (slack) line, ebb below.
// Slack = zero crossings; peaks are marked. Knots on the Y-axis, hours on X.

import { useState } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import { usePalette } from '@/hooks/use-theme-color';
import { CHART_PAD, chartFrame } from '@/lib/chart-frame';
import { formatTime } from '@/lib/datetime';
import { getAt } from '@/lib/get-at';
import type { StreamSample } from '@/lib/streams';

interface Props {
  samples: StreamSample[];
  slacks: Date[];
  now?: Date;
  floodName: string;
  ebbName: string;
  height: number;
}

type Palette = ReturnType<typeof usePalette>;

type PlotPoint = { x: number; rate: number };

type StreamGeometry = ReturnType<typeof buildStreamGeometry>;

const { left: PAD_LEFT, right: PAD_RIGHT, top: PAD_TOP, bottom: PAD_BOTTOM } = CHART_PAD;

// One lobe of the two-tone fill, clamped to one side of zero and closed back to it.
const buildLobePath = (
  points: PlotPoint[],
  zeroY: number,
  getY: (rate: number) => number,
  clampRate: (rate: number) => number,
) => {
  const edges = points.map(point => `L ${point.x.toFixed(1)} ${getY(clampRate(point.rate)).toFixed(1)}`).join(' ');

  return `M ${getAt(points, 0).x.toFixed(1)} ${zeroY} ${edges} L ${getAt(points, -1).x.toFixed(1)} ${zeroY} Z`;
};

const buildStreamGeometry = (samples: StreamSample[], width: number, height: number, now?: Date) => {
  const t0 = getAt(samples, 0).time.getTime();
  const t1 = getAt(samples, -1).time.getTime();
  const maxRate = Math.max(...samples.map(sample => Math.abs(sample.rate)), 0.5) * 1.1;
  const { plotH, x, hourTicks, nowX } = chartFrame(width, { t0, t1, height, now });
  const zeroY = PAD_TOP + plotH / 2;
  const getY = (rate: number) => zeroY - (rate / maxRate) * (plotH / 2);
  const points = samples.map(sample => ({ x: x(sample.time.getTime()), rate: sample.rate }));
  const line = points
    .map((point, vertex) => `${vertex === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${getY(point.rate).toFixed(1)}`)
    .join(' ');
  // Y ticks at 0 and ±maxRate/2-ish.
  const tick = Math.max(Math.round((maxRate / 1.1) * 0.5 * 2) / 2, 0.5);

  return {
    x,
    getY,
    zeroY,
    hourTicks,
    nowX,
    line,
    floodArea: buildLobePath(points, zeroY, getY, rate => Math.max(rate, 0)),
    ebbArea: buildLobePath(points, zeroY, getY, rate => Math.min(rate, 0)),
    yTicks: [tick, 0, -tick],
  };
};

export const StreamCurve = ({ samples, slacks, now, floodName, ebbName, height }: Props) => {
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  if (samples.length < 2) {
    return <View style={{ height }} onLayout={onLayout} />;
  }

  const flood = palette.high;
  const ebb = palette.low;
  const geometry = buildStreamGeometry(samples, width, height, now);
  const { x, hourTicks, nowX } = geometry;

  return (
    <View style={{ height }} onLayout={onLayout}>
      {width > 0 && (
        <View
          accessible
          role="img"
          aria-label="Stream rate through the day. Slack water and peak times are listed below."
        >
          <Svg width={width} height={height}>
            <RateTicks geometry={geometry} width={width} palette={palette} />

            {hourTicks.map(hourTick => (
              <SvgText
                key={`x${hourTick.t}`}
                x={x(hourTick.t)}
                y={height - 7}
                fill={palette.muted}
                fontSize={9}
                textAnchor="middle"
              >
                {hourTick.label}
              </SvgText>
            ))}

            <Path d={geometry.floodArea} fill={flood} opacity={0.18} />
            <Path d={geometry.ebbArea} fill={ebb} opacity={0.18} />
            <Path d={geometry.line} stroke={palette.text} strokeWidth={2} fill="none" />

            {nowX !== null && (
              <Line
                x1={nowX}
                y1={PAD_TOP}
                x2={nowX}
                y2={height - PAD_BOTTOM}
                stroke={palette.text}
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}

            <SlackMarks slacks={slacks} geometry={geometry} width={width} palette={palette} />

            {/* flood / ebb sense labels */}
            <SvgText x={width - PAD_RIGHT} y={PAD_TOP + 9} fill={flood} fontSize={9} textAnchor="end">
              {floodName} ▲
            </SvgText>
            <SvgText x={width - PAD_RIGHT} y={height - PAD_BOTTOM - 3} fill={ebb} fontSize={9} textAnchor="end">
              {ebbName} ▼
            </SvgText>
          </Svg>
        </View>
      )}
    </View>
  );
};

const RateTicks = ({ geometry, width, palette }: { geometry: StreamGeometry; width: number; palette: Palette }) =>
  geometry.yTicks.map(rate => (
    <G key={`y${rate}`}>
      <Line
        x1={PAD_LEFT}
        y1={geometry.getY(rate)}
        x2={width - PAD_RIGHT}
        y2={geometry.getY(rate)}
        stroke={rate === 0 ? palette.muted : palette.border}
        strokeWidth={1}
      />
      <SvgText x={PAD_LEFT - 4} y={geometry.getY(rate) + 3} fill={palette.muted} fontSize={9} textAnchor="end">
        {Math.abs(rate).toFixed(1)}
      </SvgText>
    </G>
  ));

const SlackMarks = ({
  slacks,
  geometry,
  width,
  palette,
}: {
  slacks: Date[];
  geometry: StreamGeometry;
  width: number;
  palette: Palette;
}) =>
  slacks.map(slack => {
    const slackX = geometry.x(slack.getTime());
    const isOffChart = slackX < PAD_LEFT || slackX > width - PAD_RIGHT;
    if (isOffChart) {
      return null;
    }

    return (
      <G key={slack.toISOString()}>
        <Circle cx={slackX} cy={geometry.zeroY} r={3.5} fill={palette.tint} />
        <SvgText x={slackX} y={geometry.zeroY - 6} fill={palette.muted} fontSize={9} textAnchor="middle">
          {formatTime(slack)}
        </SvgText>
      </G>
    );
  });
