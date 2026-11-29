import { applyCels, snapshotCels, type Box, type Cel, type CelsSnapshot } from './moves.ts';

export const HISTORY_LIMIT = 50;

function sameBoxes(a: Box[], b: Box[]): boolean {
  return a.length === b.length && a.every((box, i) => box.left === b[i].left && box.bottom === b[i].bottom && box.right === b[i].right && box.top === b[i].top);
}
function sameCels(a: Cel[], b: Cel[]): boolean {
  return a.length === b.length && a.every((cel, i) => cel.phase === b[i].phase && cel.duration === b[i].duration &&
    cel.pose === b[i].pose && sameBoxes(cel.hit, b[i].hit) && sameBoxes(cel.hurt, b[i].hurt));
}
export function sameSnapshot(a: CelsSnapshot, b: CelsSnapshot): boolean {
  return Object.keys(a).every(kind => sameCels(a[kind as keyof CelsSnapshot], b[kind as keyof CelsSnapshot]));
}
/** Bounded undo/redo for independent cel snapshots; recording a no-op returns false. */
export class CelsHistory {
  private readonly limit: number;
  private undoStack: CelsSnapshot[] = [];
  private redoStack: CelsSnapshot[] = [];
  constructor(limit = HISTORY_LIMIT) { this.limit = limit; }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  record(before: CelsSnapshot): boolean {
    if (sameSnapshot(before, snapshotCels())) return false;
    this.undoStack.push(before);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    return true;
  }
  undo(): boolean {
    const before = this.undoStack.pop();
    if (!before) return false;
    this.redoStack.push(snapshotCels());
    if (this.redoStack.length > this.limit) this.redoStack.shift();
    applyCels(before);
    return true;
  }
  redo(): boolean {
    const after = this.redoStack.pop();
    if (!after) return false;
    this.undoStack.push(snapshotCels());
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    applyCels(after);
    return true;
  }
}
