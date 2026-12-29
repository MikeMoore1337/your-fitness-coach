const punctuation = /[^\p{L}\p{N}]+/gu;

export type ExerciseSearchItem = {
  id: number;
  title: string;
  slug?: string | null;
  canonical_slug?: string | null;
  primary_muscle?: string | null;
  equipment?: string | null;
  primary_muscle_ids?: string[] | null;
  equipment_ids?: string[] | null;
  required_equipment_ids?: string[] | null;
  aliases?: string[] | null;
  machine_variant_tags?: string[] | null;
  execution_variant_tags?: string[] | null;
  alternatives?: Array<{ title: string }> | null;
};

export function normalizeExerciseSearchText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('ru-RU')
    .replaceAll('ё', 'е')
    .replace(punctuation, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

type SearchGroup<T extends ExerciseSearchItem> = {
  exercise: T;
  titles: string[];
  aliases: string[];
  haystack: string;
};

function canonicalKey(exercise: ExerciseSearchItem): string {
  return exercise.canonical_slug ?? exercise.slug ?? `exercise-${exercise.id}`;
}

// Empty pickers keep their level-based ordering. Prefer the actual record over a legacy alias.
export function canonicalExercises<T extends ExerciseSearchItem>(exercises: T[]) {
  const unique = new Map<string, T>();
  for (const exercise of exercises) {
    const key = canonicalKey(exercise);
    if (!unique.has(key) || exercise.slug === key) unique.set(key, exercise);
  }
  return [...unique.values()];
}

function buildSearchGroups<T extends ExerciseSearchItem>(exercises: T[]): SearchGroup<T>[] {
  const grouped = new Map<string, T[]>();
  for (const exercise of exercises) {
    const key = canonicalKey(exercise);
    grouped.set(key, [...(grouped.get(key) ?? []), exercise]);
  }

  return [...grouped.entries()].map(([key, records]) => {
    const canonical = records.find((record) => record.slug === key) ?? records[0]!;
    const titles = records.map((record) => normalizeExerciseSearchText(record.title));
    const aliases = records.flatMap((record) =>
      (record.aliases ?? []).map(normalizeExerciseSearchText),
    );
    const searchableValues = records.flatMap((record) => [
      record.title,
      record.primary_muscle ?? '',
      record.equipment ?? '',
      ...(record.aliases ?? []),
      ...(record.machine_variant_tags ?? []),
      ...(record.execution_variant_tags ?? []),
    ]);
    return {
      exercise: canonical,
      titles,
      aliases,
      haystack: normalizeExerciseSearchText(searchableValues.join(' ')),
    };
  });
}

function oneEditApart(left: string, right: string): boolean {
  if (left.length < 5 || left.slice(0, 2) !== right.slice(0, 2)) return false;
  if (Math.abs(left.length - right.length) > 1) return false;
  let i = 0;
  while (i < left.length && left[i] === right[i]) i += 1;
  if (left.length === right.length) {
    return (
      left.slice(i + 1) === right.slice(i + 1) ||
      (left[i] === right[i + 1] &&
        left[i + 1] === right[i] &&
        left.slice(i + 2) === right.slice(i + 2))
    );
  }
  return left.length > right.length
    ? left.slice(i + 1) === right.slice(i)
    : left.slice(i) === right.slice(i + 1);
}

function fuzzyMatches(value: string, tokens: string[]): boolean {
  const words = value.split(' ');
  let edits = 0;
  for (const token of tokens) {
    if (words.some((word) => word.includes(token))) continue;
    if (
      !words.some(
        (word) =>
          oneEditApart(token, word.slice(0, token.length + 1)) ||
          (word.length >= token.length && oneEditApart(token, word.slice(0, token.length - 1))),
      )
    )
      return false;
    edits += 1;
  }
  return edits === 1;
}

function synonyms(dict: Record<string, string>) {
  return new Map(
    Object.entries(dict).flatMap(([id, forms]) =>
      forms.split(' ').map((form) => [form, id] as const),
    ),
  );
}

const muscles = synonyms({
  chest: 'грудь груди грудные грудных грудную грудная грудным',
  shoulders: 'плечи плеч плеча плечо дельты дельт',
  back: 'спина спину спины спине',
  biceps: 'бицепс бицепса бицепсы бицепсов',
  triceps: 'трицепс трицепса трицепсы трицепсов',
  abs: 'пресс пресса',
  legs: 'ноги ног',
  glutes: 'ягодицы ягодиц',
});
const equipment = synonyms({
  dumbbell: 'гантель гантели гантелями гантелью гантелей гантелем гантлеи',
  barbell: 'штанга штангу штангой штанги штангою',
  kettlebell: 'гиря гирей гири гирями',
  cable: 'блок блоке блока блоком кроссовер кроссовере',
  bench: 'скамья скамье скамьей',
  machine: 'тренажер тренажере тренажерах',
});
const filler = new Set(['на', 'с', 'со', 'для', 'упражнение', 'упражнения', 'мышцы', 'мышц']);

function parseIntent(query: string) {
  const noGear = /(?:^| )без (?:оборудования|инвентаря)(?= |$)/u;
  const bare = noGear.test(query);
  const words = query.replace(noGear, ' ').split(' ').filter(Boolean);
  const groups: string[] = [];
  const tools: string[] = [];
  const rest: string[] = [];
  for (const word of words) {
    const muscle = muscles.get(word);
    const tool = equipment.get(word);
    if (muscle) groups.push(muscle);
    else if (tool) tools.push(tool);
    else if (!filler.has(word)) rest.push(word);
  }
  const unsupported =
    words.some((w) => ['не', 'кроме', 'без'].includes(w)) || (bare && tools.length > 0);
  const structured = bare || groups.length > 0 || tools.length > 0;
  return { bare, groups, tools, unsupported, structured, rest };
}

type Intent = ReturnType<typeof parseIntent>;
function fits(item: ExerciseSearchItem, intent: Intent) {
  return (
    (!intent.bare || item.required_equipment_ids?.length === 0) &&
    intent.groups.every(
      (id) =>
        item.primary_muscle_ids?.includes(id) ||
        (!item.primary_muscle_ids?.length &&
          muscles.get(normalizeExerciseSearchText(item.primary_muscle ?? '')) === id),
    ) &&
    intent.tools.every(
      (id) =>
        item.equipment_ids?.includes(id) ||
        (!item.equipment_ids?.length &&
          equipment.get(normalizeExerciseSearchText(item.equipment ?? '')) === id),
    )
  );
}

function searchRank<T extends ExerciseSearchItem>(
  group: SearchGroup<T>,
  query: string,
): number | null {
  if (!query) return 0;
  if (group.titles.includes(query)) return 0;
  if (group.aliases.includes(query)) return 1;
  if (group.titles.some((title) => title.startsWith(query))) return 2;
  if (group.aliases.some((alias) => alias.startsWith(query))) return 3;

  const tokens = query.split(' ').filter(Boolean);
  if (tokens.every((token) => group.haystack.includes(token))) return 4;
  return null;
}

export function rankExercisesForSearch<T extends ExerciseSearchItem>(
  exercises: T[],
  rawQuery: string,
): T[] {
  const query = normalizeExerciseSearchText(rawQuery);
  const groups = buildSearchGroups(exercises);
  const intent = parseIntent(query);
  const tokens = intent.structured ? intent.rest : query.split(' ');
  const ranked = groups.map((group) => {
    if (query && !intent.structured && !intent.rest.length)
      return { group, rank: null, fuzzy: false };
    const direct = searchRank(group, query);
    // Names and aliases remain searchable even when a word describes a support or grip.
    const titleFragment =
      intent.rest.length > 0 &&
      [...group.titles, ...group.aliases].some((value) => value.includes(query));
    if (
      !query ||
      (direct !== null && (direct <= 3 || titleFragment) && !intent.bare && !intent.unsupported)
    ) {
      return { group, rank: direct, fuzzy: false };
    }
    const match = fits(group.exercise, intent);
    if (intent.unsupported) return { group, rank: null, fuzzy: false };
    if (!intent.structured) return { group, rank: direct, fuzzy: true };
    // Keep literal name matching for legacy items without structured tags.
    if (
      !match &&
      !intent.bare &&
      !group.exercise.primary_muscle_ids?.length &&
      !group.exercise.equipment_ids?.length
    ) {
      return { group, rank: direct, fuzzy: false };
    }
    const ok = match && tokens.every((token) => group.haystack.includes(token));
    return { group, rank: ok ? 4 : null, fuzzy: match };
  });
  if (query && tokens.length && !ranked.some((item) => item.rank !== null)) {
    for (const item of ranked) {
      if (
        item.fuzzy &&
        [...item.group.titles, ...item.group.aliases].some((value) => fuzzyMatches(value, tokens))
      )
        item.rank = 5;
    }
  }
  return ranked
    .filter(
      (item): item is { group: SearchGroup<T>; rank: number; fuzzy: boolean } => item.rank !== null,
    )
    .sort(
      (left, right) =>
        left.rank - right.rank ||
        left.group.exercise.title.localeCompare(right.group.exercise.title, 'ru'),
    )
    .map((item) => item.group.exercise);
}

export function matchesExerciseSearch<T extends ExerciseSearchItem>(
  exercise: T,
  rawQuery: string,
): boolean {
  return rankExercisesForSearch([exercise], rawQuery).length > 0;
}
