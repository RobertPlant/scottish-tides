import Head from 'expo-router/head';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Note } from '@/components/note';
import { ScotlandMap } from '@/components/scotland-map';
import { ThemedText } from '@/components/themed-text';
import { useSidePadding } from '@/hooks/use-side-padding';
import { usePalette } from '@/hooks/use-theme-color';
import { nearestStation } from '@/lib/geo';
import { getCurrentCoords } from '@/lib/native-location';
import { useSelectedStation } from '@/lib/selected-station';
import { REGION_ORDER, type Station, STATIONS, stationById } from '@/lib/stations';
import { RACES, type Race } from '@/lib/streams';

type Palette = ReturnType<typeof usePalette>;

const listFavouriteStations = (favourites: readonly string[]) =>
  favourites.map(id => stationById(id)).filter((station): station is Station => Boolean(station));

const listRegionGroups = () =>
  REGION_ORDER.map(region => ({
    region,
    items: STATIONS.filter(station => station.region === region),
  })).filter(group => group.items.length > 0);

const useFindNearest = (open: (id: string) => void) => {
  const [locating, setLocating] = useState(false);
  const [locErr, setLocErr] = useState<string | null>(null);

  const findNearest = async () => {
    setLocErr(null);
    setLocating(true);
    try {
      const coords = await getCurrentCoords();
      if (!coords) {
        setLocErr('Location permission denied. Enable it in Settings to use this.');
        return;
      }

      const { station } = nearestStation(coords.latitude, coords.longitude);
      open(station.id);
    } catch {
      setLocErr('Could not get your location.');
    } finally {
      setLocating(false);
    }
  };

  return { locating, locErr, findNearest };
};

export default function MapScreen() {
  const sidePadding = useSidePadding();
  const palette = usePalette();
  const router = useRouter();
  const { stationId, setStationId, favourites } = useSelectedStation();
  const favStations = listFavouriteStations(favourites);
  const byRegion = listRegionGroups();

  const open = (id: string) => {
    setStationId(id);
    // Station is a tab now - switch to it rather than pushing a stacked copy.
    router.navigate({ pathname: '/station/[id]', params: { id } });
  };
  const openStream = (id: string) => router.push({ pathname: '/stream/[id]', params: { id } });

  return (
    <ScrollView contentContainerStyle={[styles.content, sidePadding]} style={{ backgroundColor: palette.background }}>
      <Head>
        <title>Ports &amp; tidal streams · Scottish Tides</title>
      </Head>
      <ScotlandMap
        stations={STATIONS}
        selectedId={stationId}
        onSelect={open}
        streams={RACES}
        onSelectStream={openStream}
      />

      <NearestButton palette={palette} open={open} />

      {favStations.length > 0 ? (
        <Group title="★ FAVOURITES" items={favStations} palette={palette} onOpen={open} />
      ) : null}

      {byRegion.map(({ region, items }) => (
        <Group key={region} title={region.toUpperCase()} items={items} palette={palette} onOpen={open} />
      ))}

      <TidalStreams palette={palette} onOpen={openStream} />

      <ThemedText type="caption" style={[styles.footer, { color: palette.muted }]}>
        More ports as the data is fitted. Each station is a small set of harmonic constituents bundled in the app, so
        predictions run entirely offline.
      </ThemedText>

      <Pressable
        onPress={() => router.push('/about')}
        accessibilityRole="link"
        accessibilityLabel="About and data sources"
        style={styles.aboutLink}
      >
        <ThemedText style={{ color: palette.accent, fontWeight: '600' }}>About &amp; data sources →</ThemedText>
      </Pressable>
    </ScrollView>
  );
}

const NearestButton = ({ palette, open }: { palette: Palette; open: (id: string) => void }) => {
  const { locating, locErr, findNearest } = useFindNearest(open);

  return (
    <>
      <Pressable
        onPress={findNearest}
        accessibilityRole="button"
        accessibilityLabel="Find tides near me"
        accessibilityState={{ busy: locating }}
        style={[styles.nearBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
      >
        <ThemedText style={{ color: palette.accent, fontWeight: '600' }}>
          {locating ? 'Locating…' : '📍 Tides near me'}
        </ThemedText>
      </Pressable>
      {locErr ? (
        <ThemedText type="caption" style={{ color: palette.muted, marginTop: -8 }} accessibilityLiveRegion="polite">
          {locErr}
        </ThemedText>
      ) : null}
    </>
  );
};

const TidalStreams = ({ palette, onOpen }: { palette: Palette; onOpen: (id: string) => void }) => (
  <View style={styles.group}>
    <ThemedText type="caption" style={[styles.groupTitle, { color: palette.muted }]}>
      ◆ TIDAL STREAMS
    </ThemedText>
    <Note tone="warn" gap={4}>
      <ThemedText type="defaultSemiBold" style={{ color: palette.low }}>
        ⚠ Estimates, not a tidal stream atlas
      </ThemedText>
      <ThemedText type="caption" style={{ color: palette.muted }}>
        Slack times and rates are modelled from the tide and published peak figures. Timing and direction are
        approximate. Verify against the pilot/atlas before committing. These races can kill.
      </ThemedText>
    </Note>
    <Card gap={0} style={styles.list}>
      {RACES.map((race, order) => (
        <RaceRow key={race.id} race={race} number={order + 1} palette={palette} onOpen={onOpen} />
      ))}
    </Card>
  </View>
);

const RaceRow = ({
  race,
  number,
  palette,
  onOpen,
}: {
  race: Race;
  number: number;
  palette: Palette;
  onOpen: (id: string) => void;
}) => {
  const isLast = number === RACES.length;

  return (
    <Pressable
      onPress={() => onOpen(race.id)}
      accessibilityRole="button"
      accessibilityLabel={`${race.name}, ${race.area}, about ${race.springPeakKn} knots at springs`}
      style={[styles.row, !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.border }]}
    >
      <View style={[styles.pin, { backgroundColor: palette.low }]}>
        <ThemedText style={styles.pinText}>{number}</ThemedText>
      </View>
      <View style={{ flex: 1 }}>
        <ThemedText type="defaultSemiBold">{race.name}</ThemedText>
        <ThemedText type="caption" style={{ color: palette.muted }}>
          {race.area}
        </ThemedText>
      </View>
      <ThemedText style={[styles.rate, { color: palette.accent }]}>~{race.springPeakKn} kn</ThemedText>
      <ThemedText style={{ color: palette.muted }}>›</ThemedText>
    </Pressable>
  );
};

// Hoisted out of MapScreen: a component declared inside another component is a
// new type on every render, so React unmounts and remounts the whole station
// list (losing its scroll position and any pressed state) whenever the screen
// re-renders - e.g. while "Locating…".
function Row({
  s,
  last,
  palette,
  onOpen,
}: {
  s: Station;
  last: boolean;
  palette: Palette;
  onOpen: (id: string) => void;
}) {
  const { isFavourite, toggleFavourite } = useSelectedStation();
  const favd = isFavourite(s.id);
  return (
    // The star sits BESIDE the row button, not inside it: nesting two
    // Pressables put a <button> inside a <button> on web, which is invalid
    // HTML and threw a hydration error.
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.border }]}>
      <Pressable
        onPress={() => toggleFavourite(s.id)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={favd ? `Remove ${s.name} from favourites` : `Add ${s.name} to favourites`}
        style={styles.star}
      >
        <ThemedText
          importantForAccessibility="no"
          style={{ fontSize: 18, color: favd ? palette.accent : palette.tabIconDefault }}
        >
          {favd ? '★' : '☆'}
        </ThemedText>
      </Pressable>
      <Pressable
        onPress={() => onOpen(s.id)}
        accessibilityRole="button"
        accessibilityLabel={`${s.name}, ${s.subtitle}${s.shift ? ', secondary port' : ''}`}
        style={styles.rowMain}
      >
        <View style={{ flex: 1 }}>
          <ThemedText type="defaultSemiBold">{s.name}</ThemedText>
          <ThemedText type="caption" style={{ color: palette.muted }}>
            {s.subtitle}
          </ThemedText>
        </View>
        {s.shift ? (
          <View style={[styles.badge, { borderColor: palette.border }]}>
            <ThemedText type="caption" style={{ color: palette.muted }}>
              secondary
            </ThemedText>
          </View>
        ) : null}
        <ThemedText style={{ color: palette.muted }}>›</ThemedText>
      </Pressable>
    </View>
  );
}

function Group({
  title,
  items,
  palette,
  onOpen,
}: {
  title: string;
  items: Station[];
  palette: Palette;
  onOpen: (id: string) => void;
}) {
  return (
    <View style={styles.group}>
      <ThemedText type="caption" style={[styles.groupTitle, { color: palette.muted }]}>
        {title}
      </ThemedText>
      <Card gap={0} style={styles.list}>
        {items.map((s, i) => (
          <Row key={s.id} s={s} last={i === items.length - 1} palette={palette} onOpen={onOpen} />
        ))}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  nearBtn: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    alignItems: 'center',
  },
  group: { gap: 8 },
  groupTitle: { letterSpacing: 0.6 },
  list: { paddingVertical: 0, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14 },
  // Carries the row's own layout now that the star is a sibling, not a child.
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  star: { paddingRight: 2 },
  pin: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  pinText: { color: '#ffffff', fontWeight: '700', fontSize: 12 },
  rate: { fontWeight: '700' },
  badge: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  footer: { lineHeight: 18 },
  aboutLink: { alignItems: 'center', paddingVertical: 4 },
});
