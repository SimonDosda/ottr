import { create } from "zustand";
import { commands, type ConnectionProfile_Serialize } from "../bindings";

type ConnectionsState = {
  profiles: ConnectionProfile_Serialize[];
  load: () => Promise<void>;
  save: (profile: ConnectionProfile_Serialize, password: string | null) => Promise<void>;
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
