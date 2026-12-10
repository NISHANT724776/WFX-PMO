import { createContext, useContext } from "react";
import type { Box, Doc, EdgeStyle, NodeKind, Pt } from "./model";
import type { PickPerson } from "./pickers";
import type { Rect } from "./routing";

export type Actions = {
  addChild: (key: string, kind?: NodeKind) => void;
  addSibling: (key: string) => void;
  toggleCollapse: (key: string) => void;
  toggleSection: (key: string) => void;
  setColor: (keys: string[], color: string | null) => void;
  tidy: (key: string) => void | Promise<void>;
  remove: (keys: string[]) => void;
  /** a live change (dragging a bend, typing): `merge` groups one gesture into a single undo step */
  change: (fn: (d: Doc) => Doc, merge?: string) => void;
  setEdgeStyle: (edgeId: string, p: Partial<EdgeStyle>, merge?: string) => void;
  select: (keys: string[], edge?: string | null) => void;
  toFlow: (p: Pt) => Pt;
  /** an end of a connector dropped on another box */
  reconnect: (edgeId: string, end: "source" | "target", nodeId: string) => void;
  /** people put under a box (null = the project) in one go; anyone already in the tree joins as a member instead of being copied */
  addPeople: (parent: string | null, userIds: string[]) => void;
  addMembership: (person: string, team: string) => void;
  doneRenaming: () => void;
};

export type CanvasCtx = {
  doc: Doc; project: { name: string; code: string; kind?: string }; edit: boolean; names: Map<string, string>; teams: Map<string, string>; vertical: boolean; dragging: boolean;
  obstacles: (Rect & { key: string })[]; spot: Set<string> | null; path: Set<string>; zoom: number;
  kidCount: Map<string, number>; memberCount: Map<string, number>; act: Actions;
  people: PickPerson[]; roles: Map<string, string>; fresh: string | null; boxOf: (key: string) => Box | undefined;
};

export const Ctx = createContext<CanvasCtx | null>(null);
export const useCanvas = () => { const c = useContext(Ctx); if (!c) throw new Error("outside the canvas"); return c; };
export const treeEdgeId = (child: string) => `t:${child}`;
export const linkEdgeId = (key: string) => `l:${key}`;
