/*
 * The event page as one flow with headings (3 Dec 2026, user decision): a block may go without a
 * title, a heading piece keeps its level (H2-H4, never H1), and the outline the editor builds from
 * the page knows each heading's section and a skipped level.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headingBlockOf, normalizeDetailPage, outlineLevelOf, pageOutline, resolveBlockKey } from '../src/data/eventDetailLayout';
import type { EventCustomBlock, EventDetailPage } from '../src/types';

const heading = (id: string, text: string, level?: number): EventCustomBlock =>
  ({ id, title: '', columns: 1, cells: [[{ id: `it-${id}`, kind: 'heading', text, ...(level ? { level } : {}) }]] }) as EventCustomBlock;
const body = (id: string, text: string): EventCustomBlock => ({ id, title: '', columns: 1, cells: [[{ id: `it-${id}`, kind: 'text', text }]] });

const page = (blocks: EventCustomBlock[], core: string[] = []): EventDetailPage => ({
  layout: [...core.map((block) => ({ block, visible: true })), ...blocks.map((b) => ({ block: `custom:${b.id}`, visible: true }))] as EventDetailPage['layout'],
  customBlocks: blocks,
  v: 3,
});

test('a block without a title is accepted and a heading keeps its level', () => {
  const res = normalizeDetailPage(page([heading('h-a', 'การเดินทาง', 2), body('b-a', 'รถไฟฟ้าสถานีใกล้งาน')]));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.value.customBlocks[0].title, '');
  assert.equal(res.value.customBlocks[0].cells[0][0].level, 2);
});

test('H1 and unknown levels are dropped (a heading reads as H3 then)', () => {
  for (const level of [1, 5, '2']) {
    const res = normalizeDetailPage(page([heading('h-a', 'หัวข้อ', level as number)]));
    assert.equal(res.ok, true);
    if (!res.ok) continue;
    assert.equal(res.value.customBlocks[0].cells[0][0].level, undefined, `level ${String(level)}`);
  }
});

test('a heading block stands for its heading: label, shortcut only for H2', () => {
  const p = page([heading('h-a', 'การเดินทาง', 2), heading('h-b', 'จอดรถ', 3)]);
  const a = resolveBlockKey(p, 'custom:h-a');
  const b = resolveBlockKey(p, 'custom:h-b');
  assert.equal(a?.label, 'การเดินทาง');
  assert.equal(a?.inShortcuts, true);
  assert.equal(b?.inShortcuts, false);
  assert.ok(headingBlockOf(p.customBlocks[0]));
  assert.equal(headingBlockOf(body('x', 'ข้อความ')), null);
  assert.equal(outlineLevelOf({ core: 'about' }), 2);
});

test('the outline gives each heading its section, depth and a skipped level', () => {
  const p = page([
    heading('h1', 'การเดินทาง', 2),
    body('b1', 'รถไฟฟ้า'),
    heading('h2', 'จอดรถ', 4), // skips H3
    body('b2', 'ลานจอด'),
    heading('h3', 'กติกา', 2),
  ]);
  const o = pageOutline(p);
  assert.deepEqual(
    o.map((e) => [e.level, e.depth, e.expected, e.end]),
    [
      [2, 0, null, 4],
      [null, 1, null, 2],
      [4, 1, 3, 4],
      [null, 2, null, 4],
      [2, 0, null, 5],
    ]
  );
});
