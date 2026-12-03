// Section heights for the screen planner (engine.js), so it knows how many open questions to show
// at once. Card sections wrap into rows, so their height grows with the number of options.
export const RIGHT_TOP = 80;
export const RIGHT_BOTTOM = 520;
export const RIGHT_WIDTH = 616;
export const TABLE_ROW = 22;

/** Card grid geometry per section type: card width, height and gap. */
export const GRID = {
  models: { w: 148, h: 150, gap: 8 },
  cards: { w: 118, h: 96, gap: 6 },
  recipes: { w: 200, h: 236, gap: 8 },
  options: { w: 196, h: 100, gap: 10 },
  solutions: { w: 200, h: 172, gap: 8 },
};

export function gridOf(sec) {
  const g = GRID[sec.type];
  const w = sec.w ?? g.w;
  const perRow = Math.max(1, Math.floor((RIGHT_WIDTH + g.gap) / (w + g.gap)));
  return { ...g, w, perRow, rows: Math.max(1, Math.ceil(sec.items.length / perRow)) };
}

const CHIP_GAP = 10;
const CHIP_ROW = 42;

/** Chip positions, wrapping to a new row when the next chip would pass the column's edge. */
export function chipLayout(items) {
  let x = 0;
  let row = 0;
  const at = items.map((c) => {
    if (x > 0 && x + c.w > RIGHT_WIDTH) {
      x = 0;
      row += 1;
    }
    const p = { x, y: row * CHIP_ROW };
    x += c.w + CHIP_GAP;
    return p;
  });
  return { at, rows: row + 1 };
}

export function summaryHeight(lines) {
  return 34 + lines.reduce((h, [, , size = 13]) => h + size + 12, 0);
}

export function tableHeight(rows) {
  return 44 + rows.length * TABLE_ROW;
}

export function sectionHeight(sec) {
  switch (sec.type) {
    case 'heading':
      return 26;
    case 'text':
      return 22;
    case 'models':
    case 'cards':
    case 'recipes':
    case 'options':
    case 'solutions': {
      const g = gridOf(sec);
      return g.rows * (g.h + g.gap) + 4;
    }
    case 'datasheet':
      return CHIP_ROW;
    case 'chips':
      return chipLayout(sec.items).rows * CHIP_ROW;
    case 'summary':
      return summaryHeight(sec.lines) + 12;
    case 'table':
      return tableHeight(sec.rows) + 12;
    case 'members':
      return sec.items.length * 72 + 8;
    case 'membersFit':
      return sec.items.length ? 104 : 0;
    default:
      throw new Error(`Unknown section type ${sec.type}`);
  }
}
