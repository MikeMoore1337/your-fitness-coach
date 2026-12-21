import { useSyncExternalStore } from 'react';
import { useFeedback } from '../../shared/ui/FeedbackProvider';

const updated = 'favorite-cardio-changed';
function subscribe(callback: () => void) {
  window.addEventListener(updated, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(updated, callback);
    window.removeEventListener('storage', callback);
  };
}

export function useFavorite(userId?: number) {
  const { toast } = useFeedback();
  const key = 'fit_cardio_favorite_v1_' + userId;
  const value = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return userId ? localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    () => null,
  );
  const match = value?.match(/^(\d+):(\d{4}-\d{2}-\d{2})$/);
  const favorite = match ? { id: Number(match[1]), date: match[2] } : null;
  function toggle(id: number, date: string) {
    if (!userId) return;
    try {
      if (favorite?.id === id) localStorage.removeItem(key);
      else localStorage.setItem(key, id + ':' + date);
      window.dispatchEvent(new Event(updated));
      toast(
        favorite?.id === id ? 'Убрано из избранного' : 'Добавлено в избранное на этом устройстве',
      );
    } catch {
      toast('Не удалось изменить избранное на этом устройстве', 'error');
    }
  }
  return { favorite, toggle };
}
