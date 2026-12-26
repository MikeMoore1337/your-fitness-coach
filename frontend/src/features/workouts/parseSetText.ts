export type ParsedSet = {
  weight: string;
  reps: string;
  kind: 'working' | 'warmup';
};

export type SetPreview = {
  durationSeconds?: number;
  rows: ParsedSet[];
  rest: number | null;
  clarify: boolean;
};

function norm(s: string) {
  return s.toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/g, ' ');
}

// Resolve only the exercise already selected in the session. A short name needs confirmation.
export function parseSetText(raw: string, title: string): SetPreview {
  if (!raw.trim() || raw.length > 600) throw Error('Введите запись до 600 символов.');
  let s = norm(raw).replace(/\.$/, '');
  const restMatch = s.match(
    /(?:[.;,]|\s)\s*отдых\s+(\d{1,4}|две|одну)\s*(мин(?:ут[аыу]?)?|с|сек(?:унд[ыау]?)?)$/,
  );
  let rest = null;
  if (restMatch) {
    const n = restMatch[1] === 'две' ? 2 : restMatch[1] === 'одну' ? 1 : Number(restMatch[1]);
    rest = n * (restMatch[2]!.startsWith('м') ? 60 : 1);
    if (rest > 3600) throw Error('Проверьте время отдыха.');
    s = s.slice(0, restMatch.index).trim();
  }
  const warmup = /^размин(?:ка|очные)\s+/.test(s);
  s = s.replace(/^(?:разминка|разминочные|рабочие)\s+/, '');
  const exercise = norm(title);
  const named = s.match(/^([а-яa-z -]+?)\s+(\d.*)$/);
  let clarify = false;
  if (named) {
    const words = exercise.split(' ');
    if (!named[1]!.split(' ').every((w) => words.includes(w)))
      throw Error('Откройте нужное упражнение и проверьте название.');
    clarify = named[1]! !== exercise;
    s = named[2]!;
  }
  // Timed holds have no repetition equivalent. Keep seconds out of strength writes.
  const hold = s.match(
    /^(?:(\d{1,3})\s*мин(?:ут[аыу]?)?\s*)?(?:(\d{1,4})\s*(?:с|сек(?:унд[аыу]?)?))?$/,
  );
  if (hold && /планк/.test(exercise) && !clarify) {
    const seconds = Number(hold[2] ?? 0);
    const total = Number(hold[1] ?? 0) * 60 + seconds;
    if (!total || total > 3600 || (hold[1] && seconds >= 60))
      throw Error('Проверьте длительность удержания.');
    return { durationSeconds: total, rows: [], rest, clarify: false };
  }
  const rows: ParsedSet[] = [];
  function add(weight: string, reps: string) {
    if (
      rows.length >= 30 ||
      Number(reps) < 1 ||
      Number(reps) > 999 ||
      Number(weight.replace(',', '.')) > 9999
    )
      throw Error('Проверьте вес и число повторений.');
    rows.push({ weight: weight.replace(',', '.'), reps, kind: warmup ? 'warmup' : 'working' });
  }
  const same = s.match(/^(\d+(?:[.,]\d{1,2})?)\s*кг\s+(\d{1,2})\s*(?:по|х|x|×|\*)\s*(\d{1,3})$/);
  const series = s.match(
    /^(\d+(?:[.,]\d{1,2})?)\s*кг\s*(?:на|х|x|×|\*)\s*(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)$/,
  );
  if (same) {
    for (let i = 0; i < Number(same[2]); i++) add(same[1]!, same[3]!);
  } else if (series) {
    for (const n of series[2]!.split(/\s*[,;]\s*/)) add(series[1]!, n);
  } else if (/подтягиван|отжиман/.test(exercise) && /^\d{1,3}(?:\s*[,;]\s*\d{1,3})*$/.test(s)) {
    for (const n of s.split(/\s*[,;]\s*/)) add('', n);
  } else {
    for (const part of s.split(/\s*;\s*|,\s+(?=\d)/)) {
      const pair = part.match(/^(\d+(?:[.,]\d{1,2})?)\s*(кг)?\s*(?:х|x|×|\*|на)\s*(\d{1,3})$/);
      if (!pair) throw Error('Проверьте запись. Например, 80 кг на 10, 10, 9, 8.');
      if (!pair[2]) clarify = true;
      add(pair[1]!, pair[3]!);
    }
  }
  if (!rows.length) throw Error('Укажите хотя бы один подход.');
  if (/гантел/.test(exercise)) clarify = true;
  return { rows, rest, clarify };
}
