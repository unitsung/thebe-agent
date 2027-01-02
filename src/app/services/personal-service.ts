import {
  ArrAdapter,
  type ArrServiceKind,
} from "../../plugins/integrations/personal/arr.ts";
import { AutoBangumiAdapter } from "../../plugins/integrations/personal/autobangumi.ts";
import {
  CloudSaverAdapter,
  type CloudSaverCloudType,
  type CloudSaverShareFile,
} from "../../plugins/integrations/personal/cloudsaver.ts";
import {
  MediaryAdapter,
  MediaryError,
} from "../../plugins/integrations/personal/mediary.ts";
import { QMediaSyncAdapter } from "../../plugins/integrations/personal/qmediasync.ts";
import { QuarkAutoSaveAdapter } from "../../plugins/integrations/personal/quark-autosave.ts";
import { loadIntegrationsConfig } from "../config/integrations-config.ts";

export type { ArrServiceKind, CloudSaverCloudType, CloudSaverShareFile };
export { MediaryError };
export type { MediaryAdapter };

export type ResolvePersonalServicesOptions = {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  mediary?: MediaryAdapter;
  cloudsaver?: CloudSaverAdapter;
  autobangumi?: AutoBangumiAdapter;
  qmediasync?: QMediaSyncAdapter;
  quarkAutoSave?: QuarkAutoSaveAdapter;
  arrFactory?: (kind: ArrServiceKind) => ArrAdapter | undefined;
};

export type ResolvedPersonalServices = {
  mediary?: MediaryAdapter;
  cloudsaver?: CloudSaverAdapter;
  autobangumi?: AutoBangumiAdapter;
  qmediasync?: QMediaSyncAdapter;
  quarkAutoSave?: QuarkAutoSaveAdapter;
  getArr: (kind: ArrServiceKind) => ArrAdapter | undefined;
};

export function resolvePersonalServices(
  options: ResolvePersonalServicesOptions = {}
): ResolvedPersonalServices {
  const loaded = loadIntegrationsConfig({
    ...(options.configPath ? { path: options.configPath } : {}),
    env: options.env ?? process.env,
  });
  const { services } = loaded;
  const fetchImpl = options.fetchImpl;

  const mediary =
    options.mediary ??
    (services.mediary
      ? new MediaryAdapter({ ...services.mediary, fetch: fetchImpl })
      : undefined);
  const cloudsaver =
    options.cloudsaver ??
    (services.cloudsaver
      ? new CloudSaverAdapter({ ...services.cloudsaver, fetch: fetchImpl })
      : undefined);
  const autobangumi =
    options.autobangumi ??
    (services.autobangumi
      ? new AutoBangumiAdapter({ ...services.autobangumi, fetch: fetchImpl })
      : undefined);
  const qmediasync =
    options.qmediasync ??
    (services.qmediasync
      ? new QMediaSyncAdapter({ ...services.qmediasync, fetch: fetchImpl })
      : undefined);
  const quarkAutoSave =
    options.quarkAutoSave ??
    (services.quarkAutoSave
      ? new QuarkAutoSaveAdapter({
          ...services.quarkAutoSave,
          fetch: fetchImpl,
        })
      : undefined);

  const getArr = (kind: ArrServiceKind): ArrAdapter | undefined => {
    if (options.arrFactory) return options.arrFactory(kind);
    const cfg = services[kind];
    return cfg ? new ArrAdapter({ kind, ...cfg, fetch: fetchImpl }) : undefined;
  };

  return {
    mediary,
    cloudsaver,
    autobangumi,
    qmediasync,
    quarkAutoSave,
    getArr,
  };
}
