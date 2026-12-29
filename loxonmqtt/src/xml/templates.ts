// Writes templates for Loxone Config. The format follows templates that are known to work,
// see test/fixtures/templates.
import type { PointType } from '../shared/types.ts';
import { round } from '../mapping/common.ts';

export interface TemplatePoint {
  key: string;
  title: string;
  type: PointType;
  unit?: string;
  min?: number;
  max?: number;
  toLoxone: boolean;
  fromLoxone: boolean;
}

/** Characters that XML 1.0 does not allow at all are dropped, the others are written as entities. */
export function xmlEscape(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, ' ').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const attrs = (a: Record<string, string | number | boolean>): string => Object.entries(a).map(([k, v]) => ` ${k}="${xmlEscape(String(v))}"`).join('');
const file = (lines: string[]): string => ['<?xml version="1.0" encoding="utf-8"?>', ...lines, ''].join('\n');

export const inputPoints = (p: TemplatePoint[]): TemplatePoint[] => p.filter((x) => x.toLoxone && (x.type === 'digital' || x.type === 'analog'));
export const outputPoints = (p: TemplatePoint[]): TemplatePoint[] => p.filter((x) => x.fromLoxone && x.type !== 'text');

const decimals = (p: TemplatePoint): number => (p.unit === '%' || p.unit === 'K' || p.unit === 'lx' || p.unit === 'W' ? 0 : p.unit === 'kWh' || p.unit === 'kW' ? 2 : 1);

/** Virtual UDP input: one line per value; "\v" stands for the number behind the key. */
export function inputTemplate(title: string, comment: string, port: number, points: TemplatePoint[]): string {
  return file([
    `<VirtualInUdp${attrs({ Title: title, Comment: comment, Address: '', Port: port })}>`,
    '\t<Info templateType="1" minVersion="14000000"/>',
    ...inputPoints(points).map((p) => {
      const analog = p.type === 'analog';
      const known = p.min !== undefined && p.max !== undefined;
      return `\t<VirtualInUdpCmd${attrs({
        Title: p.title, Comment: '', Address: '', Check: `${p.key}=\\v`, Signed: true,
        // On/off as well: a digital command would only give a short pulse for every datagram.
        Analog: true,
        SourceValLow: 0, DestValLow: 0, SourceValHigh: 100, DestValHigh: 100,
        DefVal: 0, MinVal: analog ? (known ? round(p.min!) : -2147483647) : 0, MaxVal: analog ? (known ? round(p.max!) : 2147483647) : 1,
        Unit: analog ? `<v.${decimals(p)}>${p.unit ?? ''}` : '<v>', HintText: '',
      })}/>`;
    }),
    '</VirtualInUdp>',
  ]);
}

/** Virtual output: every command calls the bridge. */
export function outputTemplate(title: string, comment: string, address: string, token: string, points: TemplatePoint[]): string {
  return file([
    `<VirtualOut${attrs({ Title: title, Comment: comment, Address: address, CmdInit: '', CloseAfterSend: true, CmdSep: ';' })}>`,
    '\t<Info templateType="3" minVersion="12021201"/>',
    ...outputPoints(points).map((p) => {
      const analog = p.type === 'analog';
      const url = `/c/${token}/${p.key}/`;
      return `\t<VirtualOutCmd${attrs({
        Title: p.title, Comment: '', CmdOnMethod: 'GET', CmdOffMethod: 'GET',
        CmdOn: url + (analog ? '<v>' : '1'), CmdOnHTTP: '', CmdOnPost: '', CmdOff: p.type === 'digital' ? `${url}0` : '', CmdOffHTTP: '', CmdOffPost: '',
        CmdAnswer: '', HintText: '', Analog: analog, Repeat: 0, RepeatRate: 0,
        ...(analog ? { SourceValHigh: 100, DestValHigh: 100 } : {}),
      })}/>`;
    }),
    '</VirtualOut>',
  ]);
}
