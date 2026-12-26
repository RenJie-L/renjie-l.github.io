import { defineStore } from 'pinia';
import type { Settings, Hit } from './Viewer';
import type { Mode } from './geometry';
export interface Mark {
  mode: Mode;
  hits: Hit[];
  note?: string;
}
export const useWorkspace = defineStore('forge', {
  state: () => ({
    settings: {
      selected: [],
      hidden: [],
      ghost: [],
      axis: 'z',
      flip: false,
      cut: false,
      position: 0.413,
      explode: 0,
      fill: true,
      boxCut: false,
      extents: [0.8, 0.8, 0.8],
    } as Settings,
    mode: 'select' as Mode,
    pending: [] as Hit[],
    marks: [] as Mark[],
    ortho: false,
    lab: false,
    snap: true,
    bvh: true,
  }),
  actions: {
    select(id: string, multi = false) {
      const s = this.settings;
      if (!id) {
        s.selected = [];
        return;
      }
      s.selected = multi ? toggle(s.selected, id) : [id];
      s.hidden = s.hidden.filter((i) => i !== id);
    },
    tool(mode: Mode) {
      this.pending = [];
      this.mode = mode;
    },
  },
});
export function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((i) => i !== id) : [...list, id];
}
