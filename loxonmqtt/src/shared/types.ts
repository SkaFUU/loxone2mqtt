// Types shared by the server and the web UI. No runtime code in here.

export type Source = 'loxone' | 'ha' | 'own';

export type Category =
  | 'switch' | 'light' | 'cover' | 'climate' | 'sensor' | 'binary' | 'button'
  | 'scene' | 'number' | 'select' | 'text' | 'lock' | 'alarm' | 'weather' | 'media' | 'robot' | 'valve' | 'presence' | 'timer' | 'other';

/** Texts for people travel as a code plus parameters; the UI translates them. */
export interface Msg { code: string; params?: Record<string, string | number> }

export type PointType = 'digital' | 'analog' | 'text' | 'pulse';
export type Way = 'direct' | 'xml';

export interface ItemValue {
  num?: number;
  unit?: string;
  text?: string;
  on?: boolean;
  /** Translated state word, e.g. "open"; see `value.*` in the UI texts. */
  code?: string;
}

export type ItemStatus =
  | 'off'          // not transferred
  | 'ok'           // transferred and working
  | 'waiting'      // transferred, a step by the user or a connection is missing
  | 'problem'      // transferred, but something is wrong
  | 'linked'       // Loxone block that an HA device is directly connected to
  | 'unsupported'; // shown for information only

export interface Item {
  id: string;
  source: Source;
  name: string;
  room: string;
  category: Category;
  /** Loxone block type or HA domain. */
  type: string;
  value: ItemValue | null;
  selected: boolean;
  direction: 'toHa' | 'toLoxone' | 'both' | 'none';
  /** Doors, gates, locks and alarms: never part of "select all". */
  sensitive: boolean;
  status: ItemStatus;
  problem?: Msg;
  way?: Way;
  linkedTo?: string;
  isNew: boolean;
}

export type PartState = 'ok' | 'connecting' | 'error' | 'unconfigured';
export interface PartHealth {
  state: PartState;
  msg?: Msg;
  /** Free text such as the Miniserver name or version. */
  detail?: string;
  since?: number;
}

export interface Health { loxone: PartHealth; bridge: PartHealth; mqtt: PartHealth; ha: PartHealth }

export type TodoKind =
  | 'setup' | 'fix-loxone' | 'fix-mqtt' | 'fix-ha' | 'new-devices' | 'export' | 'import'
  | 'problems' | 'choose' | 'no-ui-password' | 'storage';
export interface Todo { kind: TodoKind; msg: Msg; level: 'action' | 'error' | 'info'; id?: string }

export interface ExportFile { name: string; kind: 'in' | 'out'; count: number }
export interface ExportInfo {
  id: string;
  createdAt: number;
  scope: 'new' | 'all' | 'one';
  files: ExportFile[];
  names: string[];
  confirmed: boolean;
}

export interface Settings {
  lang: 'auto' | 'de' | 'en';
  autoAdopt: boolean;
  /** Also offer diagnostic values of Home Assistant devices, e.g. signal strength. */
  showDiagnostic: boolean;
  loxone: { address: string; user: string; hasPassword: boolean; ignoreCertificate: boolean };
  mqtt: {
    mode: 'auto' | 'manual'; host: string; port: number; user: string; hasPassword: boolean; tls: boolean;
    discoveryPrefix: string; baseTopic: string;
  };
  ha: { mode: 'auto' | 'manual'; url: string; hasToken: boolean };
  xml: { bridgeHost: string; httpPort: number; udpPort: number };
}

export interface Meta {
  version: string;
  mode: 'app' | 'docker';
  setupDone: boolean;
  health: Health;
  todos: Todo[];
  settings: Settings;
  exports: ExportInfo[];
  /** Addresses under which the Miniserver may reach the bridge. */
  hostCandidates: string[];
  counts: { toHa: number; toLoxone: number };
  demo?: boolean;
}

export interface AppState { meta: Meta; items: Item[] }

export type LiveMessage =
  | { t: 'snapshot'; data: AppState }
  | { t: 'items'; changed: Item[]; removed: string[] }
  | { t: 'meta'; meta: Meta };

/** One input or output of a device, e.g. "on/off" or "brightness". */
export interface PointInfo {
  ch: string;
  type: PointType;
  /** The device reports this value (goes to Loxone). */
  readable: boolean;
  /** Loxone can set this value. */
  writable: boolean;
  unit?: string;
  min?: number;
  max?: number;
  value: ItemValue | null;
  active: boolean;
  key?: string;
  target?: { uuid: string; name: string; room: string };
  /** Text values cannot travel through an XML template. */
  xmlPossible: boolean;
  lastSent?: number;
  lastCommand?: number;
}

export interface Candidate { uuid: string; name: string; room: string; type: string; score: number; usedBy?: string; /** Door, gate, lock or alarm system. */ sensitive: boolean }

/** One attribute of an entity that can be used for an own input, with a guess of what it is. */
export interface AttributeInfo { name: string; type: OwnInput['type']; unit: string; value: ItemValue }

export interface ItemDetails {
  id: string;
  points: PointInfo[];
  candidates: Record<string, Candidate[]>;
  advanced: { label: string; value: string }[];
  own?: OwnInput;
  attributes?: AttributeInfo[];
}

export interface OwnInput {
  id?: string;
  name: string;
  room: string;
  type: 'digital' | 'analog' | 'text';
  unit: string;
  direction: 'toLoxone' | 'fromLoxone' | 'both';
  link:
    /** With `attr` that attribute of the entity travels to Loxone instead of its state; `ch` is empty then. */
    | { kind: 'entity'; itemId: string; ch: string; attr?: string }
    | { kind: 'mqtt'; stateTopic: string; commandTopic: string; path: string };
}

export interface PreviewLine {
  id: string;
  name: string;
  room: string;
  change: 'add' | 'remove';
  to: 'ha' | 'loxone';
  /** Names of the values that travel, as channel codes. */
  parts: string[];
  sensitive: boolean;
  note?: Msg;
}

export interface TestResult { ok: boolean; msg: Msg; steps: { msg: Msg; state: 'ok' | 'fail' | 'manual' }[] }

export interface LogLine { time: number; level: 'debug' | 'info' | 'warn' | 'error'; area: string; text: string }
