import { DateInput } from '../../shared/ui/PickerInput';
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { api, apiFile, getUserFacingErrorMessage } from '../../shared/api/client';
import type { ApiSchemas } from '../../shared/api/types';
import s from './PersonalProgress.module.css';
const url = '/api/v1/me/progress-photos';
const poses: Record<string, string> = { front: 'Спереди', side: 'Сбоку', back: 'Со спины' };
type Photo = ApiSchemas['Photo'];
const label = (p: Photo) => p.day.split('-').reverse().join('.') + ' · ' + poses[p.pose];
function Picture({
  photo,
  small = false,
  download = false,
}: {
  photo: Photo;
  small?: boolean;
  download?: boolean;
}) {
  const [src, set] = useState('');
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true,
      href = '';
    void apiFile(url + '/' + photo.id + (small ? '?thumbnail=true' : ''))
      .then(({ blob }) => {
        if (active) {
          href = URL.createObjectURL(blob);
          set(href);
        }
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
      if (href) URL.revokeObjectURL(href);
    };
  }, [photo.id, small]);
  return failed ? (
    <span role="alert">Снимок недоступен.</span>
  ) : src ? (
    <>
      <img className={small ? s.thumb : undefined} src={src} alt={label(photo)} />
      {download && (
        <a href={src} download={'progress-' + photo.day + '.jpg'}>
          Скачать снимок
        </a>
      )}
    </>
  ) : (
    <span role="status">Загрузка…</span>
  );
}
function Measurements({ day }: { day: string }) {
  const q = useQuery({
    queryKey: ['photo-day', day],
    queryFn: () =>
      api<ApiSchemas['ProgressReportResponse']>(
        '/api/v1/workouts/progress/report?period=custom&date_from=' + day + '&date_to=' + day,
      ),
  });
  const keys: Record<string, string> = {
    weight_kg: 'Вес',
    waist_cm: 'Талия',
    chest_cm: 'Грудь',
    thigh_cm: 'Бедро',
    hips_cm: 'Бёдра',
    biceps_cm: 'Бицепс',
  };
  const values = q.data?.body.trends
    .filter((t) => keys[t.metric] && t.points.length)
    .map(
      (t) => keys[t.metric] + ' ' + t.points[0]?.value + (t.metric === 'weight_kg' ? ' кг' : ' см'),
    );
  return (
    <p>
      {day.split('-').reverse().join('.')} ·{' '}
      {q.isError
        ? 'Замеры недоступны'
        : q.isPending
          ? 'Загружаем замеры…'
          : values?.join(', ') || 'Нет замеров'}
    </p>
  );
}
function Compare({ first, others }: { first: Photo; others: Photo[] }) {
  const [id, set] = useState('');
  const [mode, show] = useState('pair');
  const [amount, adjust] = useState(50);
  const [grid, toggle] = useState(true);
  const [position, move] = useState([100, 0, 0]);
  const second = others.find((p) => p.id === id) ?? others[0];
  if (!second)
    return <p>Добавьте снимок того же ракурса за другой день или загрузите предыдущие фото.</p>;
  return (
    <>
      <label>
        Второй снимок
        <select value={second.id} onChange={(e) => set(e.target.value)}>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {label(p)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Сравнение
        <select value={mode} onChange={(e) => show(e.target.value)}>
          <option value="pair">Рядом</option>
          <option value="first">{first.day.split('-').reverse().join('.')}</option>
          <option value="second">{second.day.split('-').reverse().join('.')}</option>
          <option value="split">Разделитель</option>
          <option value="opacity">Наложение</option>
        </select>
      </label>
      <div className={s.frames + ' ' + (grid ? s.grid : '')}>
        <div className={s.frame} hidden={mode === 'second'}>
          <Picture key={first.id} photo={first} />
        </div>
        <div
          className={s.frame}
          hidden={mode === 'first'}
          style={{
            position: ['split', 'opacity'].includes(mode) ? 'absolute' : 'relative',
            inset: 0,
            clipPath: mode === 'split' ? 'inset(0 0 0 ' + amount + '%)' : undefined,
            opacity: mode === 'opacity' ? amount / 100 : 1,
          }}
        >
          <div
            style={{
              height: '100%',
              transform:
                'translate(' +
                position[1] +
                '%,' +
                position[2] +
                '%) scale(' +
                (position[0] ?? 100) / 100 +
                ')',
            }}
          >
            <Picture key={second.id} photo={second} />
          </div>
        </div>
      </div>
      {['split', 'opacity'].includes(mode) && (
        <label>
          {mode === 'split' ? 'Разделитель' : 'Прозрачность'}
          <input type="range" value={amount} onChange={(e) => adjust(+e.target.value)} />
        </label>
      )}
      <label>
        <input type="checkbox" checked={grid} onChange={() => toggle(!grid)} /> Направляющие
      </label>
      {['Масштаб второго снимка', 'По горизонтали', 'По вертикали'].map((l, i) => (
        <label key={l}>
          {l}
          <input
            type="range"
            min={i ? -50 : 50}
            max={i ? 50 : 200}
            value={position[i]}
            onChange={(e) => move(position.map((x, j) => (j === i ? +e.target.value : x)))}
          />
        </label>
      ))}
      <Measurements day={first.day} />
      <Measurements day={second.day} />
    </>
  );
}
export function CoachPhotos({ clientId }: { clientId: number }) {
  const [open, set] = useState(false);
  return (
    <div className={s.progress}>
      <button onClick={() => set(!open)} aria-expanded={open}>
        Фото с разрешения клиента
      </button>
      {open && (
        <article>
          <ProgressPhotos clientId={clientId} page={13} go={() => undefined} today="" />
        </article>
      )}
    </div>
  );
}
export function ProgressPhotos({
  clientId,
  page,
  go,
  today,
}: {
  clientId?: number;
  page: number;
  go: (n: number) => void;
  today: string;
}) {
  const [selected, select] = useState('');
  const [camera, set] = useState(false);
  const [message, notify] = useState('');
  const q = useInfiniteQuery({
    queryKey: ['private-photos', clientId ?? 'me'],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<ApiSchemas['Gallery']>(
        url + '?offset=' + pageParam + (clientId ? '&client_id=' + clientId : ''),
      ),
    getNextPageParam: (p, pages) => (p.more ? pages.length * 12 : undefined),
    gcTime: 0,
    retry: false,
    refetchInterval: clientId ? 30000 : false,
  });
  const change = useMutation({
    gcTime: 0,
    mutationFn: ({ method, path, body }: { method: string; path: string; body?: unknown }) =>
      api<Photo | undefined>(url + path, { method, body }),
    onSuccess: async (result) => {
      select(result?.id ?? '');
      notify(result ? 'Сохранено.' : 'Снимок удалён.');
      await q.refetch();
      go(13);
    },
  });
  if (q.isError)
    return <button onClick={() => void q.refetch()}>Повторить загрузку фотографий</button>;
  if (!q.data?.pages[0]) return <p role="status">Загружаем записи…</p>;
  const { available, link_id } = q.data.pages[0];
  const items = q.data.pages.flatMap((p) => p.items);
  const item = items.find((p) => p.id === selected) ?? items[0];
  const controls = (p?: Photo) => (
    <div className={s.pair} key={p?.id}>
      <label>
        Дата
        <DateInput name="day" required max={today} defaultValue={p?.day ?? today} />
      </label>
      <label>
        Ракурс
        <select name="pose" defaultValue={p?.pose}>
          {Object.entries(poses).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  const more = q.hasNextPage && (
    <button disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
      Ещё фото
    </button>
  );
  return (
    <>
      {!available && <p role="status">Хранилище фотографий недоступно.</p>}
      {change.isError ? (
        <p role="alert">
          {getUserFacingErrorMessage(change.error, 'Не удалось сохранить изменения.')}
        </p>
      ) : (
        message && <p role="status">{message}</p>
      )}
      {page === 12 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const body = new FormData(e.currentTarget);
            const file = body.get('file');
            if (file instanceof File && file.size > 12582912)
              return notify('Размер файла не должен превышать 12 МБ.');
            change.mutate({ method: 'POST', path: '', body });
          }}
        >
          {controls()}
          <p>
            До 12 МБ и 24 мегапикселей. Если формат не поддерживается, сохраните копию в режиме
            «Наиболее совместимый».
          </p>
          <label>
            <input type="checkbox" checked={camera} onChange={() => set(!camera)} /> Использовать
            камеру, если доступна
          </label>
          <label>
            Снимок
            <input
              type="file"
              required
              name="file"
              accept="image/jpeg,image/png"
              capture={camera ? 'user' : undefined}
            />
          </label>
          <label>
            <input type="checkbox" required name="consent" value="true" /> Согласен на закрытое
            хранение снимка и миниатюры. Доступ тренеру даю отдельно.
          </label>
          <button className={s.cta} disabled={!available || change.isPending}>
            Сохранить фото
          </button>
        </form>
      ) : !item ? (
        <p>
          {clientId ? 'Нет доступных снимков.' : 'Пока нет снимков. Можно начать с одного ракурса.'}
        </p>
      ) : page === 13 ? (
        <>
          {available && (
            <div className={s.pair}>
              {items.map((p) => (
                <button key={p.id} aria-pressed={p.id === selected} onClick={() => select(p.id)}>
                  <Picture photo={p} small />
                  <br />
                  {label(p)}
                </button>
              ))}
            </div>
          )}
          {more}
          {selected === item.id && (
            <>
              {available && (
                <div>
                  <div className={s.frames}>
                    <div className={s.frame}>
                      <Picture key={item.id} photo={item} download={!clientId} />
                    </div>
                  </div>
                </div>
              )}
              {!clientId && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    change.mutate({
                      method: 'PUT',
                      path: '/' + item.id,
                      body: Object.fromEntries(new FormData(e.currentTarget)),
                    });
                  }}
                >
                  {controls(item)}
                  <button disabled={change.isPending}>Сохранить дату и ракурс</button>
                </form>
              )}
            </>
          )}
          {!clientId && (
            <button className={s.cta} onClick={() => go(12)}>
              Добавить фото
            </button>
          )}
        </>
      ) : (
        <>
          <label>
            Снимок
            <select value={item.id} onChange={(e) => select(e.target.value)}>
              {items.map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p)}
                </option>
              ))}
            </select>
          </label>
          {more}
          {page === 14 ? (
            available && (
              <Compare
                first={item}
                others={items.filter((p) => p.pose === item.pose && p.day !== item.day)}
              />
            )
          ) : (
            <div key={item.id}>
              {available && <Picture photo={item} small />}
              <p>{item.shared ? 'Тренер видит этот снимок.' : 'Только вы видите этот снимок.'}</p>
              {item.shared ? (
                <button
                  disabled={change.isPending}
                  onClick={() =>
                    change.mutate({
                      method: 'PUT',
                      path: '/' + item.id + '/permission',
                      body: { link_id: null },
                    })
                  }
                >
                  Отозвать доступ
                </button>
              ) : (
                page === 15 &&
                (link_id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      change.mutate({
                        method: 'PUT',
                        path: '/' + item.id + '/permission',
                        body: { link_id },
                      });
                    }}
                  >
                    <label>
                      <input type="checkbox" required /> Разрешаю текущему тренеру просматривать
                      только этот снимок до отзыва доступа или завершения сотрудничества.
                    </label>
                    <button className={s.cta} disabled={change.isPending || !available}>
                      Разрешить просмотр
                    </button>
                  </form>
                ) : (
                  <p>Нет активного тренера.</p>
                ))
              )}
              {page === 16 && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    change.mutate({ method: 'DELETE', path: '/' + item.id });
                  }}
                >
                  <label>
                    <input type="checkbox" required /> Удалить снимок и миниатюру без возможности
                    восстановления
                  </label>
                  <button disabled={change.isPending}>Удалить фото</button>
                </form>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
