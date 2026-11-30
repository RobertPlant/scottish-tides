// The per-station day view: now/next (today only), day navigation, spring/neap badge, scrubbable curve,
// HW/LW table, sun & moon, and the 7-day overview.

import { type ComponentProps, type ReactNode, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { Card } from '@/components/card';
import { DayNav } from '@/components/day-nav';
import { Note } from '@/components/note';
import { SunMoonCard } from '@/components/sun-moon-card';
import { ThemedText } from '@/components/themed-text';
import { TideCurve } from '@/components/tide-curve';
import { TideTable } from '@/components/tide-table';
import { WeekOverview } from '@/components/week-overview';
import { useDayNav } from '@/hooks/use-day-nav';
import { useHydrated } from '@/hooks/use-hydrated';
import { useSidePadding } from '@/hooks/use-side-padding';
import { usePalette } from '@/hooks/use-theme-color';
import { sunTimes } from '@/lib/astronomy';
import { ymdAddDays } from '@/lib/datetime';
import type { Station } from '@/lib/stations';
import { classifyTide, dayEvents, dayHeightSeries, dayRange, tidalStats, tideClassKey } from '@/lib/tide-day';

type Palette = ReturnType<typeof usePalette>;

type DayNavState = ReturnType<typeof useDayNav>;

// Swipe left → next day, swipe right → previous day. gesture-handler rather than
// PanResponder, whose panHandlers RN-Web passes to the DOM node as unknown event
// handlers. activeOffsetX/failOffsetY keep it to clearly-horizontal drags, so the
// chart keeps its scrub and vertical scrolling still reaches the ScrollView. Rebuilt
// when the day changes - a day only ever changes between gestures.
const useDaySwipe = (ymd: string, setDay: (ymd: string) => void) =>
  useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .activeOffsetX([-24, 24])
        .failOffsetY([-24, 24])
        .onEnd(event => {
          if (event.translationX <= -40) {
            setDay(ymdAddDays(ymd, 1));
          } else if (event.translationX >= 40) {
            setDay(ymdAddDays(ymd, -1));
          }
        }),
    [ymd, setDay],
  );

export const StationDayView = ({
  station,
  initialYmd,
  header,
}: {
  station: Station;
  /** Optional starting day from a shareable ?d=YYYY-MM-DD link. */
  initialYmd?: string;
  /** Screen-specific identity header rendered above the day view. */
  header?: ReactNode;
}) => {
  const sidePadding = useSidePadding();
  const palette = usePalette();
  // Everything below the header is "what the tide is doing today", which the
  // static export cannot know - see use-hydrated.ts. Until the client takes
  // over, this screen is its header and nothing else.
  const hydrated = useHydrated();
  const nav = useDayNav({ initialYmd });
  const swipe = useDaySwipe(nav.ymd, nav.setDay);

  return (
    <ScrollView contentContainerStyle={[styles.content, sidePadding]} style={{ backgroundColor: palette.background }}>
      <GestureDetector gesture={swipe}>
        <View style={styles.inner}>
          {header}
          {hydrated ? <DayDetail station={station} nav={nav} palette={palette} /> : null}
          <StationNote station={station} palette={palette} />
        </View>
      </GestureDetector>
    </ScrollView>
  );
};

const DayDetail = ({ station, nav, palette }: { station: Station; nav: DayNavState; palette: Palette }) => {
  const { ymd, dayStart, isToday, now } = nav;
  const events = useMemo(() => dayEvents(station, dayStart), [station, dayStart]);
  const series = useMemo(() => dayHeightSeries(station, dayStart), [station, dayStart]);
  // midday, so sunrise/sunset land on this civil day (UK midnight is the previous UTC day in summer)
  const noon = new Date(dayStart.getTime() + 12 * 3600_000);
  const sun = sunTimes(noon, station.lat, station.lon);
  const range = dayRange(events);
  const tideClass = classifyTide(range, tidalStats(station));
  const classColor = palette[tideClassKey(tideClass.label)];
  const shownNow = isToday ? now : undefined;

  return (
    <>
      <DayNav nav={nav}>
        <View style={[styles.badge, { backgroundColor: classColor }]}>
          <ThemedText style={styles.badgeText}>
            {tideClass.label} · {tideClass.coefficient}
          </ThemedText>
        </View>
        <ThemedText type="caption" style={{ color: palette.muted }}>
          {range.toFixed(1)} m range
        </ThemedText>
      </DayNav>

      <ChartCard series={series} events={events} now={shownNow} sun={sun} palette={palette} />

      <SunMoonCard noon={noon} sun={sun} />

      <WeekOverview
        station={station}
        fromYmd={ymd}
        selectedYmd={ymd}
        todayYmd={nav.todayYmd}
        onSelectDay={nav.setDay}
      />
    </>
  );
};

// On web the chart hint shows on hover to keep the chart clean; on native (no
// hover) it stays visible so tap-to-read is still discoverable.
const ChartCard = ({
  series,
  events,
  now,
  sun,
  palette,
}: Pick<ComponentProps<typeof TideCurve>, 'series' | 'events' | 'now' | 'sun'> & { palette: Palette }) => {
  const [chartHovered, setChartHovered] = useState(false);
  const isHintHidden = Platform.OS === 'web' && !chartHovered;

  return (
    <Card onPointerEnter={() => setChartHovered(true)} onPointerLeave={() => setChartHovered(false)}>
      <TideCurve series={series} events={events} now={now} height={220} sun={sun} />
      <ThemedText type="caption" style={[{ color: palette.muted }, isHintHidden && styles.hintHidden]}>
        Tap the chart to read the level at any time. Gold band = daylight.
      </ThemedText>
      <TideTable events={events} now={now} />
    </Card>
  );
};

const StationNote = ({ station, palette }: { station: Station; palette: Palette }) => (
  <Note>
    <ThemedText type="caption" style={{ color: palette.muted }}>
      {station.shift
        ? `Secondary port, derived from ${station.shift.based_on ?? 'a nearby gauge'} by a constant Admiralty offset.`
        : 'Standard port, predicted directly from its own gauge.'}
    </ThemedText>
    {station.data.obs_span ? (
      <ThemedText type="caption" style={{ color: palette.muted }}>
        Fitted from gauge data {station.data.obs_span[0]} → {station.data.obs_span[1]}.
      </ThemedText>
    ) : null}
    <ThemedText type="caption" style={{ color: palette.muted }}>
      Heights vs {station.data.datum?.replace('The data refer to ', '') ?? 'chart datum'}. Astronomical only (no surge).
      Water levels, not streams. Never plan a race transit from these tables.
    </ThemedText>
  </Note>
);

const styles = StyleSheet.create({
  content: { padding: 16 },
  inner: { gap: 16 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  hintHidden: { opacity: 0 },
});
