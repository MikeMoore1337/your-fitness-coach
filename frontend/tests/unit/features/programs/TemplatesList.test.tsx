import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplatesList } from '../../../../src/features/programs/TemplatesList';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { NavigationProvider } from '../../../../src/shared/navigation/router';

const profile = vi.hoisted(() => ({ active: false }));
vi.mock('../../../../src/app/AuthProvider', () => ({
  useAuth: () => ({
    user: {
      id: 1,
      has_active_program: profile.active,
      profile: {
        timezone: 'Europe/Moscow',
        goal: 'recomposition',
        level: 'beginner',
        workouts_per_week: 3,
      },
    },
    reloadUser: vi.fn(),
  }),
}));

vi.mock('../../../../src/features/programs/ProgramBuilder', () => ({
  ProgramBuilder: ({
    editingTemplate,
    saveAsCopy,
  }: {
    editingTemplate: { title: string };
    saveAsCopy: boolean;
  }) => <div>{`${saveAsCopy ? 'copy' : 'update'}:${editingTemplate.title}`}</div>,
}));

const templateBase = {
  slug: 'template',
  goal: 'recomposition',
  level: 'intermediate',
  owner_user_id: null,
  owner_telegram_user_id: null,
  owner_full_name: null,
  created_by_user_id: null,
  is_public: true,
  is_assigned_to_current_user: false,
  is_active_for_current_user: false,
  assigned_by_user_id: null,
  assigned_by_full_name: null,
  days: [
    {
      id: 1,
      day_number: 1,
      title: 'День 1',
      exercises: [
        {
          id: 1,
          exercise_id: 1,
          exercise_title: 'Приседания',
          prescribed_sets: 3,
          prescribed_reps: '8',
          rest_seconds: 90,
          notes: null,
          has_guide: true,
        },
      ],
    },
  ],
};

function renderList(
  mode: 'full' | 'summary' = 'full',
  panel?: 'library' | 'operations' | 'replace' | 'create',
  matching = false,
) {
  window.history.replaceState(
    null,
    '',
    matching
      ? '/app?section=programs&start=match'
      : '/app?section=programs&view=manage' + (panel ? '&panel=' + panel : ''),
  );
  window.scrollTo = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <NavigationProvider>
          <TemplatesList mode={mode} matching={matching} />
        </NavigationProvider>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

describe('TemplatesList editing', () => {
  let activeProgram = true;
  let activeProgramSource: 'own' | 'trainer' | 'foreign' = 'own';
  let deleteResponse: (() => Promise<Response>) | null = null;
  let previewDetailChanged = false;

  beforeEach(() => {
    profile.active = false;
    activeProgram = true;
    activeProgramSource = 'own';
    deleteResponse = null;
    previewDetailChanged = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = String(input);
      const method = init?.method?.toUpperCase() ?? 'GET';
      if (path === '/api/v1/programs/templates/mine') {
        return new Response(
          JSON.stringify([
            {
              ...templateBase,
              id: 10,
              title: 'Готовый шаблон',
              is_example: true,
              can_edit: false,
            },
            {
              ...templateBase,
              id: 11,
              title: 'Моя программа',
              slug: 'custom-template',
              is_example: false,
              can_edit: true,
              is_public: false,
              owner_user_id: 1,
            },
            {
              ...templateBase,
              id: 12,
              title: 'Активная программа',
              slug: 'active-template',
              is_example: false,
              can_edit: true,
              is_public: false,
              owner_user_id:
                activeProgramSource === 'own' ? 1 : activeProgramSource === 'foreign' ? 99 : null,
              is_active_for_current_user: activeProgram,
              is_assigned_to_current_user: activeProgram,
              assigned_by_user_id: activeProgramSource === 'trainer' ? 99 : null,
              assigned_by_full_name: activeProgramSource === 'trainer' ? 'Тренер Анна' : null,
              assigned_program_id: 42,
            },
          ]),
          { status: 200 },
        );
      }
      if (path === '/api/v1/programs/templates/10' && method === 'GET') {
        return new Response(
          JSON.stringify({
            ...templateBase,
            id: 10,
            title: previewDetailChanged ? 'Готовый шаблон обновлён' : 'Готовый шаблон',
            is_example: true,
            can_edit: false,
          }),
          { status: 200 },
        );
      }
      if (path === '/api/v1/programs/templates/20' && method === 'GET') {
        return new Response(
          JSON.stringify({
            ...templateBase,
            id: 20,
            title: 'Фуллбади по правилам',
            split_type: 'full_body',
            is_example: true,
            can_edit: false,
          }),
          { status: 200 },
        );
      }
      if (path === '/api/v1/programs/assigned/42' && method === 'DELETE') {
        if (deleteResponse) return deleteResponse();
        activeProgram = false;
        return new Response(null, { status: 204 });
      }
      if (path.startsWith('/api/v1/programs/templates/') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (path === '/api/v1/programs/templates/hidden') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (path === '/api/v1/programs/templates/recommendation') {
        return new Response(
          JSON.stringify({
            status: 'recommended',
            criteria: {
              goal: 'recomposition',
              experience: 'beginner',
              workouts_per_week: 3,
              training_location: null,
              available_equipment_ids: null,
              profile_fields_used: [],
            },
            missing_fields: [],
            message: 'Сначала посмотрите состав программы.',
            recommendation: {
              template: {
                ...templateBase,
                id: 20,
                title: 'Фуллбади по правилам',
                split_type: 'full_body',
                is_example: true,
                can_edit: false,
              },
              reason: 'Подходит по цели, уровню и частоте.',
              fit_facts: ['Три тренировки за цикл.'],
              limitations: ['Оборудование не проверялось.'],
            },
            alternatives: [],
            requires_explicit_start: true,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([
    ['active', 'today'],
    ['scheduled', 'programs'],
  ])(
    'routes a confirmed %s assignment explicitly after opening a selection deep link',
    async (status, section) => {
      const plan = {
        ...templateBase,
        id: 10,
        title: 'Базовая программа',
        is_example: true,
        level: 'beginner',
        default_duration_weeks: 4,
        program_metadata: { days_per_week: 3 },
        days: [1, 2, 3].map((id) => ({
          ...templateBase.days[0],
          id,
          day_number: id,
          title: 'День ' + id,
        })),
      };
      const assignments: unknown[] = [];
      vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
        switch (String(input)) {
          case '/api/v1/programs/templates/mine':
            return Response.json([plan]);
          case '/api/v1/programs/templates/hidden':
          case '/api/v1/programs/exercises':
            return Response.json([]);
          case '/api/v1/me/equipment-profiles':
            return Response.json({ profiles: [] });
          case '/api/v1/programs/templates/recommendation':
            return Response.json({ status: 'no_match' });
          case '/api/v1/programs/templates/10':
            return Response.json(plan);
          case '/api/v1/programs/templates/10/assign-to-me':
            assignments.push(JSON.parse(String(init?.body)));
            return Response.json({
              status,
              workouts_created: 12,
              user_program_id: 5,
              duration_weeks: 4,
            });
          default:
            throw new Error(String(input));
        }
      });
      renderList('full', undefined, true);
      fireEvent.click(await screen.findByRole('button', { name: 'Посмотреть программу' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Настроить запуск' }));
      const submit = await screen.findByRole('button', { name: 'Подтвердить запуск' });
      expect(assignments).toHaveLength(0);
      fireEvent.click(submit);
      await waitFor(() => expect(window.location.search).toBe('?section=' + section));
      expect(assignments).toEqual([
        expect.objectContaining({ replace_active: false, duration_weeks: 4 }),
      ]);
    },
  );

  it('opens a personal copy editor for a ready-made template', async () => {
    renderList('full', 'library');

    fireEvent.click(await screen.findByRole('button', { name: 'Настроить копию' }));

    expect(screen.getByText('copy:Готовый шаблон')).toBeInTheDocument();
  });

  it('keeps a stale preview out of the assignment flow', async () => {
    renderList('full', 'library');

    fireEvent.click(
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' }),
    );
    previewDetailChanged = true;
    fireEvent.click(screen.getByRole('button', { name: 'Настроить расписание и запустить' }));

    expect(
      await screen.findByRole('heading', { name: 'Готовый шаблон обновлён' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Данные обновились. Проверьте сведения выше и повторите назначение.'),
    ).toBeInTheDocument();
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.some(([input]) => String(input).includes('/assign-to-me')),
    ).toBe(false);
  });

  it('updates an owned template directly', async () => {
    renderList('full', 'library');

    const programCard = (
      await screen.findByRole('button', { name: 'Посмотреть программу «Моя программа»' })
    ).closest('article');
    expect(programCard).not.toBeNull();
    fireEvent.click(within(programCard!).getByRole('button', { name: 'Редактировать' }));

    expect(screen.getByText('update:Моя программа')).toBeInTheDocument();
  });

  it('shows a short overview and focused destinations instead of a long library', async () => {
    renderList();
    expect(await screen.findByRole('heading', { name: 'Центр управления' })).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'Активная программа' });
    expect(screen.getByRole('navigation', { name: 'Управление программой' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Программы и шаблоны/ }));
    expect(
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' }),
    ).toBeInTheDocument();
    expect(window.location.search).toContain('panel=library');
    fireEvent.click(screen.getByRole('button', { name: 'К центру управления' }));
    expect(screen.getByRole('navigation', { name: 'Управление программой' })).toBeInTheDocument();
  });

  it('keeps the trainer-assigned original read-only on overview', async () => {
    activeProgramSource = 'trainer';
    renderList();
    expect(await screen.findByText(/Назначил тренер/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Редактировать шаблон' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Настроить свою копию' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Посмотреть состав' })).toBeInTheDocument();
  });

  it('opens replacement and creation as separate destinations', async () => {
    renderList();
    await screen.findByRole('heading', { name: 'Активная программа' });
    fireEvent.click(screen.getByRole('button', { name: /Заменить программу/ }));
    expect(screen.getByRole('button', { name: 'Подбор по параметрам' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Выбрать шаблон' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'К центру управления' }));
    fireEvent.click(screen.getByRole('button', { name: /Создать или импортировать/ }));
    expect(window.location.search).toContain('panel=create');
    expect(screen.queryByRole('button', { name: 'Подбор по параметрам' })).not.toBeInTheDocument();
  });

  it('shows that the active program is already assigned', async () => {
    renderList();

    expect(await screen.findByRole('heading', { name: 'Активная программа' })).toBeInTheDocument();
    expect(screen.getByText('Активна')).toBeInTheDocument();
  });

  it('shows assigned-program deletion only in full management mode', async () => {
    renderList();

    const activeSection = (
      await screen.findByRole('heading', { name: 'Активная программа' })
    ).closest('section');
    expect(activeSection).not.toBeNull();
    expect(within(activeSection!).queryByText('Другие действия')).not.toBeInTheDocument();
    const sharePanel = within(activeSection!).getByRole('region', {
      name: 'Поделиться программой',
    });
    const deleteButton = within(activeSection!).getByRole('button', {
      name: 'Удалить программу',
    });
    expect(deleteButton).toHaveClass('btn-danger', 'program-active__delete-action');
    expect(sharePanel.nextElementSibling).toBe(deleteButton);

    cleanup();
    renderList('summary');
    const summarySection = (
      await screen.findByRole('heading', { name: 'Активная программа' })
    ).closest('section');
    expect(summarySection).not.toBeNull();
    expect(within(summarySection!).queryByText('Другие действия')).not.toBeInTheDocument();
    expect(
      within(summarySection!).queryByRole('button', { name: 'Удалить программу' }),
    ).not.toBeInTheDocument();
  });

  it.each(['trainer', 'foreign'] as const)(
    'keeps deletion available without a share panel for a %s active program',
    async (source) => {
      activeProgramSource = source;
      renderList();

      const activeSection = (
        await screen.findByRole('heading', { name: 'Активная программа' })
      ).closest('section');
      expect(activeSection).not.toBeNull();
      expect(
        within(activeSection!).queryByRole('region', { name: 'Поделиться программой' }),
      ).not.toBeInTheDocument();
      expect(
        within(activeSection!).getByRole('button', { name: 'Удалить программу' }),
      ).toBeInTheDocument();
    },
  );

  it('keeps an active assignment visible after removal of its source template', async () => {
    activeProgram = false;
    profile.active = true;
    renderList('summary');
    expect(await screen.findByRole('heading', { name: 'Есть активная программа' })).toBeVisible();
    expect(screen.queryByText('План ещё не выбран')).not.toBeInTheDocument();
  });

  it('does not show active-program deletion when no program is assigned', async () => {
    activeProgram = false;
    renderList();

    const activeSection = (
      await screen.findByRole('heading', { name: 'План ещё не выбран' })
    ).closest('section');
    expect(activeSection).not.toBeNull();
    expect(
      within(activeSection!).queryByRole('button', { name: 'Удалить программу' }),
    ).not.toBeInTheDocument();
  });

  it('confirms assigned-program deletion and sends the assigned program id', async () => {
    renderList();
    const activeSection = (
      await screen.findByRole('heading', { name: 'Активная программа' })
    ).closest('section');
    fireEvent.click(within(activeSection!).getByRole('button', { name: 'Удалить программу' }));

    const dialog = await screen.findByRole('dialog', { name: 'Удалить текущую программу?' });
    expect(
      within(dialog).getByText(
        'Программа перестанет быть активной, а будущие запланированные тренировки будут отменены. История выполненных тренировок и сам шаблон программы сохранятся.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить программу' }));

    expect(await screen.findByRole('heading', { name: 'План ещё не выбран' })).toBeInTheDocument();
    expect(await screen.findByText('Программа удалена')).toBeInTheDocument();
    const deleteCalls = vi
      .mocked(globalThis.fetch)
      .mock.calls.filter(
        ([input, init]) =>
          String(input) === '/api/v1/programs/assigned/42' && init?.method === 'DELETE',
      );
    expect(deleteCalls).toHaveLength(1);
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.map(([input]) => String(input))
        .filter((path) => path.includes('/templates/12')),
    ).toHaveLength(0);
  });

  it('does not delete when confirmation is cancelled', async () => {
    renderList();
    const activeSection = (
      await screen.findByRole('heading', { name: 'Активная программа' })
    ).closest('section');
    fireEvent.click(within(activeSection!).getByRole('button', { name: 'Удалить программу' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить текущую программу?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.some(([input]) => String(input) === '/api/v1/programs/assigned/42'),
    ).toBe(false);
  });

  it('maps an in-progress deletion conflict to the user-facing message', async () => {
    deleteResponse = async () =>
      new Response(
        JSON.stringify({ detail: 'Cannot delete a program while a workout is in progress' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      );
    renderList();
    const activeSection = (
      await screen.findByRole('heading', { name: 'Активная программа' })
    ).closest('section');
    fireEvent.click(within(activeSection!).getByRole('button', { name: 'Удалить программу' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить текущую программу?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить программу' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Сначала завершите текущую тренировку - во время неё программу удалить нельзя.',
    );
    expect(screen.getByRole('heading', { name: 'Активная программа' })).toBeInTheDocument();
  });

  it('disables repeated deletion while the request is pending', async () => {
    let resolveDelete!: (response: Response) => void;
    deleteResponse = () => new Promise<Response>((resolve) => (resolveDelete = resolve));
    renderList();
    const activeSection = (
      await screen.findByRole('heading', { name: 'Активная программа' })
    ).closest('section');
    fireEvent.click(within(activeSection!).getByRole('button', { name: 'Удалить программу' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить текущую программу?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить программу' }));

    await waitFor(() =>
      expect(
        within(activeSection!).getByRole('button', { name: 'Удалить программу' }),
      ).toBeDisabled(),
    );
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.filter(([input]) => String(input) === '/api/v1/programs/assigned/42'),
    ).toHaveLength(1);
    resolveDelete(new Response(null, { status: 204 }));
  });

  it('shows ready-template actions in order without the owner deletion menu', async () => {
    renderList('full', 'library');
    const readyCard = (
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' })
    ).closest('article')!;
    const actions = readyCard.querySelector<HTMLElement>('.program-template-card__actions')!;

    const actionLabels = within(actions)
      .getAllByRole('button')
      .map((button) => button.textContent?.trim());
    expect(actionLabels).toEqual(['Настроить копию', 'Запустить', 'Скрыть шаблон']);
    expect(actions).toHaveClass('program-template-card__actions--example');
    expect(readyCard.querySelector('details.program-danger-menu')).toBeNull();

    const ownCard = (
      await screen.findByRole('button', { name: 'Посмотреть программу «Моя программа»' })
    ).closest('article')!;
    expect(within(ownCard).getByText('Другие действия')).toBeInTheDocument();
    expect(
      within(ownCard).getByRole('region', { name: 'Поделиться программой' }),
    ).toBeInTheDocument();
    expect(
      within(ownCard).queryByRole('button', { name: 'Скрыть шаблон' }),
    ).not.toBeInTheDocument();
  });

  it('does not hide a ready template when confirmation is cancelled', async () => {
    renderList('full', 'library');
    const card = (
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' })
    ).closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Скрыть шаблон' }));
    const dialog = await screen.findByRole('dialog', { name: 'Скрыть шаблон?' });
    expect(within(dialog).getByText('Готовый шаблон')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.filter(
          ([input, init]) => String(input).includes('/templates/10') && init?.method === 'DELETE',
        ),
    ).toHaveLength(0);
  });

  it('hides only the selected ready template through its existing DELETE endpoint', async () => {
    renderList('full', 'library');
    const card = (
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' })
    ).closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Скрыть шаблон' }));
    const dialog = await screen.findByRole('dialog', { name: 'Скрыть шаблон?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скрыть' }));

    await waitFor(() =>
      expect(
        vi
          .mocked(globalThis.fetch)
          .mock.calls.filter(
            ([input, init]) =>
              String(input) === '/api/v1/programs/templates/10' && init?.method === 'DELETE',
          ),
      ).toHaveLength(1),
    );
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.filter(
          ([input, init]) =>
            String(input) === '/api/v1/programs/templates/11' && init?.method === 'DELETE',
        ),
    ).toHaveLength(0);
  });

  it('blocks repeat taps during a pending hide and unlocks after completion', async () => {
    let resolveDelete!: (response: Response) => void;
    const originalFetch = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      if (String(input) === '/api/v1/programs/templates/10' && init?.method === 'DELETE') {
        return new Promise<Response>((resolve) => {
          resolveDelete = resolve;
        });
      }
      return originalFetch(input, init);
    });

    renderList('full', 'library');
    const card = (
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' })
    ).closest('article')!;
    const hideButton = within(card).getByRole('button', { name: 'Скрыть шаблон' });
    fireEvent.click(hideButton);
    const dialog = await screen.findByRole('dialog', { name: 'Скрыть шаблон?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скрыть' }));
    await waitFor(() => expect(hideButton).toBeDisabled());
    fireEvent.click(hideButton);
    expect(
      vi
        .mocked(globalThis.fetch)
        .mock.calls.filter(
          ([input, init]) =>
            String(input) === '/api/v1/programs/templates/10' && init?.method === 'DELETE',
        ),
    ).toHaveLength(1);

    resolveDelete(new Response(null, { status: 204 }));
    await waitFor(() => expect(hideButton).not.toBeDisabled());
  });

  it('shows network errors and allows retrying the same ready-template action', async () => {
    let attempts = 0;
    const originalFetch = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      if (String(input) === '/api/v1/programs/templates/10' && init?.method === 'DELETE') {
        attempts += 1;
        return Promise.resolve(
          new Response(JSON.stringify({ detail: 'Сбой удаления шаблона' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return originalFetch(input, init);
    });

    renderList('full', 'library');
    const card = (
      await screen.findByRole('button', { name: 'Посмотреть шаблон «Готовый шаблон»' })
    ).closest('article')!;
    const hideButton = within(card).getByRole('button', { name: 'Скрыть шаблон' });
    fireEvent.click(hideButton);
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Скрыть шаблон?' })).getByRole('button', {
        name: 'Скрыть',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Сервис временно недоступен. Попробуйте ещё раз.',
    );
    await waitFor(() => expect(hideButton).not.toBeDisabled());
    fireEvent.click(hideButton);
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Скрыть шаблон?' })).getByRole('button', {
        name: 'Скрыть',
      }),
    );
    await waitFor(() => expect(attempts).toBe(2));
  });

  it('keeps template deletion on the template endpoint', async () => {
    renderList('full', 'library');
    const card = (
      await screen.findByRole('button', { name: 'Посмотреть программу «Моя программа»' })
    ).closest('article');
    fireEvent.click(within(card!).getByText('Другие действия'));
    fireEvent.click(within(card!).getByRole('button', { name: 'Удалить программу' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить программу?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));

    await waitFor(() =>
      expect(
        vi
          .mocked(globalThis.fetch)
          .mock.calls.some(
            ([input, init]) =>
              String(input) === '/api/v1/programs/templates/11' && init?.method === 'DELETE',
          ),
      ).toBe(true),
    );
  });

  it('makes own-program creation primary when no program is active', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const path = String(input);
      if (path === '/api/v1/programs/templates/mine') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (path === '/api/v1/programs/templates/hidden') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });

    renderList();

    expect(await screen.findByRole('heading', { name: 'План ещё не выбран' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Создать свою программу' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Подобрать программу' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Выбрать готовую' })).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Управление программой' }),
    ).not.toBeInTheDocument();
  });

  it('previews a deterministic recommendation before explicit start', async () => {
    renderList();

    fireEvent.click(await screen.findByRole('button', { name: /Заменить программу/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Подбор по параметрам' }));
    expect(screen.queryByRole('button', { name: 'Начать подбор' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    fireEvent.click(screen.getByRole('radio', { name: /Место не важно/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Далее' }));
    fireEvent.click(screen.getByRole('radio', { name: /Не проверять оборудование/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Показать рекомендацию' }));

    expect(await screen.findByText('Фуллбади по правилам')).toBeInTheDocument();
    expect(screen.getByText('Подходит по цели, уровню и частоте.')).toBeInTheDocument();
    expect(screen.getByText('Оборудование не проверялось.')).toBeInTheDocument();

    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Ваш результат' })).getByRole('button', {
        name: 'Посмотреть план',
      }),
    );
    expect(screen.getByRole('dialog', { name: /Фуллбади по правилам/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Настроить расписание и запустить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Назначить по расписанию' }));
    expect(
      await screen.findByRole('dialog', { name: 'Заменить активную программу?' }),
    ).toBeInTheDocument();

    const requestedPaths = vi.mocked(globalThis.fetch).mock.calls.map(([input]) => String(input));
    expect(requestedPaths).toContain('/api/v1/programs/templates/recommendation');
    expect(requestedPaths.some((path) => path.includes('/assign-to-me'))).toBe(false);
  });
});
