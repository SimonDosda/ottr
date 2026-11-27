import { create } from "zustand";
import { commands, type ConnectionProfile } from "../bindings";

type ConnectionsState = {
  profiles: ConnectionProfile[];
  load: () => Promise<void>;
  save: (profile: ConnectionProfile, password: string | null) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

export const useConnections = create<ConnectionsState>((set, get) => ({
  profiles: [],
  load: async () => {
    set({ profiles: await commands.listConnections() });
  },
  save: async (profile, password) => {
    await commands.saveConnection(profile, password);
    await get().load();
  },
  remove: async (id) => {
    await commands.deleteConnection(id);
    await get().load();
  },
}));
