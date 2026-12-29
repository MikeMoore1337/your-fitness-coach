import { DisclosureIcon } from '../../shared/ui/common';

export function NutritionExtraLabel({ title, note }: { title: string; note: string }) {
  return (
    <>
      <span className="nutrition-extras__copy">
        <strong>{title}</strong>
        <small>{note}</small>
      </span>
      <DisclosureIcon />
    </>
  );
}
