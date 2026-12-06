import type { Label } from '../../server/src/types.ts';

/** Display name and colour of each conversation label, in the order the picker shows them. */
export const LABELS: { key: Label; name: string; color: string }[] = [
  { key: 'red', name: 'Rouge', color: '#e5484d' },
  { key: 'orange', name: 'Orange', color: '#f76b15' },
  { key: 'yellow', name: 'Jaune', color: '#f5c211' },
  { key: 'green', name: 'Vert', color: '#30a46c' },
  { key: 'blue', name: 'Bleu', color: '#3e63dd' },
  { key: 'purple', name: 'Violet', color: '#8e4ec6' },
];

export const labelInfo = (key: Label) => LABELS.find((l) => l.key === key)!;
