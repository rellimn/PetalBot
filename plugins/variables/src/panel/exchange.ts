/** Components as files to share: JSON with a format marker, checked like any saved component. */
import { ExportFile, type SavedComponent } from '../component/schema.ts';

export function exportFile(component: SavedComponent): { name: string; text: string } {
  const file = { format: 'petalbot-component', version: 1, component };
  return {
    name: `${component.name}.petalbot-component.json`,
    text: `${JSON.stringify(file, null, 2)}\n`,
  };
}

export function parseExportFile(
  text: string,
): { ok: true; component: SavedComponent } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' };
  }
  const parsed = ExportFile.safeParse(data);
  return parsed.success
    ? { ok: true, component: parsed.data.component }
    : { ok: false, error: 'This file is not a PetalBot component.' };
}
