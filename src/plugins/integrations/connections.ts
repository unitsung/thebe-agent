export type PasswordServiceIntegration = {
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

export type MediaryIntegration = {
  baseUrl: string;
  token?: string;
  password?: string;
};

export type IntegrationsConfigData = {
  mediary?: MediaryIntegration;
  qbittorrent?: PasswordServiceIntegration;
  aria2?: Aria2Integration;
  prowlarr?: ApiKeyServiceIntegration;
  cloudsaver?: TokenAuthServiceIntegration;
  webSearch?: WebSearchIntegration;
  sqmusic?: PasswordServiceIntegration;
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
  adguard?: PasswordServiceIntegration;
  serviceApis?: ServiceApiIntegration[];
};
