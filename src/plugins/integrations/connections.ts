export type QBittorrentIntegration = {
  baseUrl: string;
  username?: string;
  password?: string;
};

export type Aria2Integration = {
  baseUrl: string;
  secret?: string;
};

export type ApiKeyServiceIntegration = {
  baseUrl: string;
  apiKey?: string;
};

export type TokenAuthServiceIntegration = {
  baseUrl: string;
  token?: string;
  username?: string;
  password?: string;
};

export type WebSearchIntegration = {
  endpoint: string;
};

export type SqMusicIntegration = {
  baseUrl: string;
  username?: string;
  password?: string;
};

export type NeteaseIntegration = {
  baseUrl: string;
};

export type QuarkAutoSaveIntegration = {
  baseUrl: string;
  token?: string;
};

export type ServiceApiIntegration = {
  id: string;
  baseURL: string;
  openapiPath?: string;
  openapiURL?: string;
  headers?: Record<string, string>;
  headersEnv?: Record<string, string>;
  resourceKinds?: string[];
  readOperations?: string[];
  readMethods?: string[];
};

export type IntegrationsConfigData = {
  qbittorrent?: QBittorrentIntegration;
  aria2?: Aria2Integration;
  prowlarr?: ApiKeyServiceIntegration;
  cloudsaver?: TokenAuthServiceIntegration;
  webSearch?: WebSearchIntegration;
  sqmusic?: SqMusicIntegration;
  netease?: NeteaseIntegration;
  autobangumi?: TokenAuthServiceIntegration;
  qmediasync?: TokenAuthServiceIntegration;
  quarkAutoSave?: QuarkAutoSaveIntegration;
  radarr?: ApiKeyServiceIntegration;
  sonarr?: ApiKeyServiceIntegration;
  seerr?: ApiKeyServiceIntegration;
  proxmox?: ApiKeyServiceIntegration & { tokenId?: string };
  portainer?: ApiKeyServiceIntegration;
  beszel?: ApiKeyServiceIntegration;
  unifi?: ApiKeyServiceIntegration;
  pihole?: ApiKeyServiceIntegration;
  adguard?: QBittorrentIntegration;
  serviceApis?: ServiceApiIntegration[];
};
