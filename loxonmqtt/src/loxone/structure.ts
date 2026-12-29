// Turns LoxAPP3.json into a small model the rest of the program works with.

export interface LoxControl {
  /** uuidAction: target of commands and our stable identity. Sub-controls look like "uuid/AI1". */
  uuid: string;
  name: string;
  room: string;
  category: string;
  type: string;
  details: Record<string, unknown>;
  states: Record<string, string>;
  subs: LoxControl[];
  /** Asks for a visualisation password; cannot be switched by us. */
  secured: boolean;
  readOnly: boolean;
  parent?: string;
}

export interface Structure {
  serial: string;
  name: string;
  model: number;
  lastModified: string;
  controls: LoxControl[];
  /** All controls and sub-controls by UUID. */
  byUuid: Map<string, LoxControl>;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function parseStructure(text: string): Structure {
  const doc = obj(JSON.parse(text));
  const ms = obj(doc.msInfo);
  const rooms = obj(doc.rooms);
  const cats = obj(doc.cats);
  const byUuid = new Map<string, LoxControl>();

  const read = (key: string, raw: unknown, parent?: LoxControl): LoxControl | null => {
    const c = obj(raw);
    const uuid = str(c.uuidAction) || key;
    const type = str(c.type);
    if (!uuid || !type) return null;
    const states: Record<string, string> = {};
    for (const [n, u] of Object.entries(obj(c.states))) if (typeof u === 'string') states[n] = u;
    // Bitmap: 1 = only referenced, 2 = read only (since 11.0).
    const restrictions = Number(c.restrictions) || 0;
    const ctl: LoxControl = {
      uuid,
      name: str(c.name).trim() || type,
      room: str(obj(rooms[str(c.room)]).name) || parent?.room || '',
      category: str(obj(cats[str(c.cat)]).name) || parent?.category || '',
      type,
      details: obj(c.details),
      states,
      subs: [],
      secured: c.isSecured === true || parent?.secured === true,
      readOnly: (restrictions & 2) !== 0 || parent?.readOnly === true,
      ...(parent ? { parent: parent.uuid } : {}),
    };
    byUuid.set(uuid, ctl);
    for (const [k, s] of Object.entries(obj(c.subControls))) {
      const sub = read(k, s, ctl);
      if (sub) ctl.subs.push(sub);
    }
    return ctl;
  };

  const controls: LoxControl[] = [];
  for (const [k, c] of Object.entries(obj(doc.controls))) {
    const ctl = read(k, c);
    if (ctl) controls.push(ctl);
  }
  return {
    serial: str(ms.serialNr),
    name: str(ms.msName) || str(ms.projectName) || 'Miniserver',
    model: Number(ms.miniserverType ?? -1),
    lastModified: str(doc.lastModified),
    controls,
    byUuid,
  };
}

/** Reads a Loxone number format such as "%.1f°C" or "<v.2> kW". */
export function parseFormat(format: unknown): { unit: string; decimals: number } {
  const f = str(format).trim();
  const m = /%[-+ 0#]*\d*(?:\.(\d+))?l?[dfiueg]|<v(?:\.(\d+))?[^>]*>/i.exec(f);
  if (!m) return { unit: '', decimals: 1 };
  const integer = /[diu]$/i.test(m[0]);
  const unit = f.slice(m.index + m[0].length).replace(/%%/g, '%').replace(/<[^>]*>/g, '').trim();
  return { unit, decimals: integer ? 0 : Number(m[1] ?? m[2] ?? 0) };
}
