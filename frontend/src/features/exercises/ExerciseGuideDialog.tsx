import './exerciseGuide.css';
import { useOptionalAuth } from '../../app/AuthProvider';
import { useTelegramOverlayBackButton } from '../../shared/telegram/useTelegramOverlayBackButton';
import { Icon } from '../../shared/ui/Icon';
import { SegmentedControl, DisclosureIcon } from '../../shared/ui/common';
import type { ExerciseGuideNavigation } from './useExerciseGuide';
import { hasMismatchedPoster } from './exercisePoster';
import { ExerciseMediaAsset } from './ExerciseMediaAsset';
import { useLayoutEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { Exercise, ExerciseHistory } from '../../shared/api/types';
import { Badge, ErrorState, LoadingState } from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { ExerciseGuideMedia } from './ExerciseGuideMedia';
import { ExerciseProgressPanel } from './ExerciseProgressPanel';
import { knownEquipmentLabel, localizedEquipmentDisplayLabel } from '../../shared/equipmentLabels';

const difficultyLabels: Record<Exercise['difficulty_level'], string> = {
  beginner: 'Начальный уровень',
  intermediate: 'Средний уровень',
  advanced: 'Продвинутый уровень',
};

function resolveDialogDocumentTop() {
  if (document.body.style.position === 'fixed') {
    const lockedBodyTop = Number.parseFloat(document.body.style.top);
    if (Number.isFinite(lockedBodyTop)) return Math.max(0, -lockedBodyTop);
  }
  return window.scrollY;
}

export function ExerciseGuideDialog({
  exerciseId,
  exerciseTitle,
  onClose,
  navigation,
  catalog,
  alongside = false,
  onSelect,
}: {
  navigation?: ExerciseGuideNavigation;
  catalog?: Exercise[];
  alongside?: boolean;
  onSelect?: () => void;
  exerciseId: number;
  exerciseTitle: string;
  onClose: () => void;
}) {
  const viewer = useOptionalAuth()?.user?.id;
  const [trail, setTrail] = useState<Array<{ id: number; title: string }>>([]);
  const [localTab, setLocalTab] = useState('technique');
  const currentExercise = trail.at(-1) ?? { id: exerciseId, title: exerciseTitle };
  const tab = trail.length ? localTab : (navigation?.tab ?? localTab);
  const nested = Boolean(trail.length || navigation?.nested);
  const [wide, setWide] = useState(
    () => window.matchMedia?.('(min-width: 900px)').matches ?? false,
  );
  useLayoutEffect(() => {
    const media = window.matchMedia?.('(min-width: 900px)');
    const update = () => setWide(media?.matches ?? false);
    media?.addEventListener?.('change', update);
    return () => media?.removeEventListener?.('change', update);
  }, []);
  const docked = alongside && wide;
  const back = () => {
    if (!trail.length) {
      onClose();
      return;
    }
    setTrail(trail.slice(0, -1));
    setLocalTab('alternatives');
  };
  const [dialogScrollTop] = useState(resolveDialogDocumentTop);
  const [mediaExpanded, setMediaExpanded] = useState(false);
  const modalRef = useModalA11y<HTMLDivElement>(!docked && !mediaExpanded, back);
  const dockRef = useRef<HTMLDivElement>(null);
  const panelRef = docked ? dockRef : modalRef;
  useTelegramOverlayBackButton(docked && !mediaExpanded, back);
  useLayoutEffect(() => {
    if (!docked) return;
    const origin = document.activeElement;
    return () => {
      if (origin instanceof HTMLElement && origin.isConnected)
        origin.focus({ preventScroll: true });
    };
  }, [docked]);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.scrollTop = 0;
    panel.querySelector<HTMLElement>('#exercise-guide-title')?.focus({ preventScroll: true });
  }, [currentExercise.id, panelRef]);
  function selectTab(value: string) {
    if (navigation && !trail.length) navigation.selectTab(value);
    else setLocalTab(value);
    if (panelRef.current) panelRef.current.scrollTop = 0;
  }
  const details = useQuery({
    queryKey: ['exercises', currentExercise.id, 'details', viewer],
    staleTime: 60000,
    queryFn: () => api<Exercise>(`/api/v1/programs/exercises/${currentExercise.id}`),
  });
  const history = useQuery({
    queryKey: ['exercises', currentExercise.id, 'history', viewer],
    enabled: tab === 'progress',
    queryFn: () => api<ExerciseHistory>(`/api/v1/programs/exercises/${currentExercise.id}/history`),
  });
  const guide = details.data?.guide;
  const primaryMuscles = useMemo(
    () => guide?.muscles.filter((muscle) => muscle.role_id === 'primary') ?? [],
    [guide?.muscles],
  );
  const secondaryMuscles = useMemo(
    () => guide?.muscles.filter((muscle) => muscle.role_id === 'secondary') ?? [],
    [guide?.muscles],
  );
  const alternatives = guide?.alternatives ?? details.data?.alternatives ?? [];
  const equipmentLabel = localizedEquipmentDisplayLabel(
    details.data?.equipment_ids,
    details.data?.equipment,
  );

  const media =
    guide?.media.filter(
      (item) => !hasMismatchedPoster(item.url) && !hasMismatchedPoster(item.poster),
    ) ?? [];
  const openAlternative = (alternative: (typeof alternatives)[number]) => {
    if (navigation && !trail.length && catalog?.some((item) => item.id === alternative.id)) {
      navigation.open(alternative, true);
    } else {
      setTrail([...trail, { id: alternative.id, title: alternative.title }]);
      setLocalTab('technique');
    }
  };

  const content = (
    <div
      className={docked ? 'exercise-guide-dock' : 'modal exercise-guide-modal'}
      role="dialog"
      aria-modal={docked ? undefined : true}
      aria-labelledby="exercise-guide-title"
      onKeyDown={(event) => {
        if (docked && event.key === 'Escape' && !mediaExpanded) {
          event.preventDefault();
          back();
        }
      }}
      style={
        docked
          ? undefined
          : { position: 'absolute', top: dialogScrollTop, bottom: 'auto', height: '100dvh' }
      }
    >
      {!docked && <div className="modal__backdrop" aria-hidden="true" onClick={back} />}
      <div
        className={`${docked ? '' : 'modal__panel'} card exercise-guide-modal__panel exercise-guide-reader`}
        ref={panelRef}
        tabIndex={-1}
      >
        <div className="exercise-guide-return">
          <button
            type="button"
            className="secondary exercise-guide-modal__close"
            aria-label={nested ? 'К упражнению' : 'Закрыть карточку упражнения'}
            onClick={back}
          >
            <Icon name="arrow-left" size={20} />
            {nested ? 'К упражнению' : alongside || onSelect ? 'К результатам' : 'Вернуться'}
          </button>
          {onSelect && !nested && (
            <button type="button" className="primary" onClick={onSelect}>
              Выбрать
            </button>
          )}
        </div>
        <div data-glass="" data-glass-variant="regular" className="exercise-guide-modal__head">
          <div>
            <h2 className="modal__title" id="exercise-guide-title" aria-live="polite" tabIndex={-1}>
              {details.data?.title ?? currentExercise.title}
            </h2>
            {details.data && (
              <p className="muted">
                {[
                  details.data.primary_muscle,
                  equipmentLabel,
                  difficultyLabels[details.data.difficulty_level],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>
        </div>
        <SegmentedControl
          ariaLabel="Разделы упражнения"
          value={tab}
          onChange={selectTab}
          options={[
            { label: 'Техника', value: 'technique' },
            { label: 'Мой прогресс', value: 'progress' },
            { label: 'Замены', value: 'alternatives' },
          ]}
        />
        <div
          className="exercise-guide-modal__body"
          role="tabpanel"
          aria-label={
            tab === 'progress' ? 'Мой прогресс' : tab === 'alternatives' ? 'Замены' : 'Техника'
          }
          tabIndex={0}
        >
          {tab === 'progress' ? (
            <>
              <ExerciseProgressPanel
                data={history.data}
                error={history.error instanceof Error ? history.error : null}
                isLoading={history.isLoading}
              />
              {history.error && (
                <button type="button" className="secondary" onClick={() => void history.refetch()}>
                  Повторить
                </button>
              )}
              {history.data && !history.data.last_performed && (
                <button type="button" className="secondary" onClick={() => selectTab('technique')}>
                  Вернуться к технике
                </button>
              )}
            </>
          ) : (
            <>
              {details.isLoading && <LoadingState />}
              {details.error && (
                <ErrorState
                  message={(details.error as Error).message}
                  retry={() => void details.refetch()}
                />
              )}
              {details.data && tab === 'alternatives' && (
                <section className="exercise-guide-section exercise-guide-alternatives">
                  <p>Сравните мышцу, инвентарь и уровень. Просмотр не меняет программу.</p>
                  {!alternatives.length && <p>Проверенных замен в каталоге пока нет.</p>}
                  {alternatives.map((alternative) => {
                    const item = catalog?.find((row) => row.id === alternative.id);
                    return (
                      <button
                        type="button"
                        className="secondary exercise-guide-alternative"
                        key={alternative.id}
                        aria-label={alternative.title}
                        onClick={() => openAlternative(alternative)}
                      >
                        {item && (
                          <ExerciseMediaAsset
                            className="exercise-catalog-item__thumb"
                            alt=""
                            thumbnailUrl={item.media_thumbnail_url}
                            thumbnailSources={item.media_thumbnail_sources}
                            variant="thumbnail"
                          />
                        )}
                        <span>
                          <strong>{alternative.title}</strong>
                          {item && (
                            <small>
                              {[
                                item.primary_muscle,
                                localizedEquipmentDisplayLabel(item.equipment_ids, item.equipment),
                                difficultyLabels[item.difficulty_level],
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                          )}
                        </span>
                        <Icon name="chevron-right" size={20} />
                      </button>
                    );
                  })}
                </section>
              )}
              {details.data && tab === 'technique' && (
                <div className="exercise-guide-card">
                  {details.data.is_custom && <Badge>Пользовательское упражнение</Badge>}
                  {media.length ? (
                    <ExerciseGuideMedia
                      startWithPoster
                      key={currentExercise.id}
                      items={media}
                      onExpandedChange={setMediaExpanded}
                    />
                  ) : guide ? (
                    <section
                      className="exercise-guide-media-empty"
                      aria-label="Изображение упражнения"
                    >
                      <strong>Изображение пока недоступно</strong>
                      <p>Для этого упражнения нет проверенного визуального материала.</p>
                    </section>
                  ) : null}

                  {guide ? (
                    <div className="exercise-guide-notes">
                      {!!guide.technique_steps.length && (
                        <section className="exercise-guide-note exercise-guide-note--technique">
                          <h3>Техника выполнения</h3>
                          <ol>
                            {guide.technique_steps.map((step) => (
                              <li key={step}>{step}</li>
                            ))}
                          </ol>
                        </section>
                      )}
                      {guide.breathing && (
                        <details className="exercise-guide-note">
                          <summary className="yfc-disclosure-summary">
                            <h3>Дыхание</h3>
                            <DisclosureIcon />
                          </summary>
                          <p>{guide.breathing}</p>
                        </details>
                      )}
                      {!!guide.common_mistakes.length && (
                        <details className="exercise-guide-note exercise-guide-note--warning">
                          <summary className="yfc-disclosure-summary">
                            <h3>Частые ошибки</h3>
                            <DisclosureIcon />
                          </summary>
                          <ul>
                            {guide.common_mistakes.map((mistake) => (
                              <li key={mistake}>{mistake}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  ) : (
                    <section className="exercise-guide-empty" aria-labelledby="guide-empty-title">
                      <span className="eyebrow">Доступные сведения</span>
                      <h3 id="guide-empty-title">Техника пока не добавлена</h3>
                      <p>
                        Для этого упражнения нет проверенного пошагового руководства. Мы не заменяем
                        его общими или неподтверждёнными советами.
                      </p>
                    </section>
                  )}

                  <div className="exercise-guide-facts">
                    {(primaryMuscles.length > 0 || details.data.primary_muscle) && (
                      <section
                        className="exercise-guide-section"
                        aria-labelledby="guide-primary-muscles"
                      >
                        <h3 id="guide-primary-muscles">Основные мышцы</h3>
                        {primaryMuscles.length > 0 ? (
                          <div className="exercise-guide-muscles">
                            {primaryMuscles.map((muscle) => (
                              <article
                                className="exercise-guide-muscle"
                                key={muscle.identifier ?? muscle.name}
                              >
                                <strong>{muscle.name}</strong>
                                {muscle.function && <p>{muscle.function}</p>}
                              </article>
                            ))}
                          </div>
                        ) : (
                          <div className="toolbar wrap">
                            <Badge>{details.data.primary_muscle}</Badge>
                          </div>
                        )}
                      </section>
                    )}

                    {secondaryMuscles.length > 0 && (
                      <section
                        className="exercise-guide-section"
                        aria-labelledby="guide-secondary-muscles"
                      >
                        <h3 id="guide-secondary-muscles">Дополнительные мышцы</h3>
                        <div className="exercise-guide-muscles">
                          {secondaryMuscles.map((muscle) => (
                            <article
                              className="exercise-guide-muscle"
                              key={muscle.identifier ?? muscle.name}
                            >
                              <strong>{muscle.name}</strong>
                              {muscle.function && <p>{muscle.function}</p>}
                            </article>
                          ))}
                        </div>
                      </section>
                    )}

                    {(guide?.equipment.length || equipmentLabel) && (
                      <section className="exercise-guide-section" aria-labelledby="guide-equipment">
                        <h3 id="guide-equipment">Оборудование</h3>
                        <div className="toolbar wrap">
                          {guide?.equipment.length ? (
                            guide.equipment.map((item) => (
                              <Badge key={item.identifier}>
                                {knownEquipmentLabel(item.identifier) ?? item.name}
                              </Badge>
                            ))
                          ) : (
                            <Badge>{equipmentLabel}</Badge>
                          )}
                        </div>
                      </section>
                    )}

                    {!!guide?.safety_notes.length && (
                      <section
                        className="exercise-guide-section exercise-guide-section--safety"
                        aria-labelledby="guide-safety"
                      >
                        <h3 id="guide-safety">Что важно для безопасности</h3>
                        <ul>
                          {guide.safety_notes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </div>

                  {guide && (
                    <footer className="exercise-guide-source">
                      <span>Материал и иллюстрации</span>
                      <p>
                        Источник:{' '}
                        <a href={guide.source_url} target="_blank" rel="noreferrer">
                          {guide.source_name}
                        </a>
                        {' · '}
                        {guide.source_license_url ? (
                          <a href={guide.source_license_url} target="_blank" rel="noreferrer">
                            {guide.source_license}
                          </a>
                        ) : (
                          guide.source_license
                        )}
                      </p>
                    </footer>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
  return docked ? content : createPortal(content, document.body);
}
