// Section heights shared by the layout (view.js) and the screen planner (engine.js),
// so the planner knows how many open questions fit on screen at once.
export const RIGHT_TOP = 80;
export const RIGHT_BOTTOM = 520;
export const TABLE_ROW = 22;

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
      return 162;
    case 'cards':
      return 106;
    case 'chips':
      return 42;
    case 'recipes':
      return 246;
    case 'options':
      return 110;
    case 'summary':
      return summaryHeight(sec.lines) + 12;
    case 'table':
      return tableHeight(sec.rows) + 12;
    default:
      throw new Error(`Unknown section type ${sec.type}`);
  }
}
