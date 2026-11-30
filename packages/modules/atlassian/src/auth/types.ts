/** The base URLs of the two products. Neither ends with `/`. Jira paths start with `/rest/api/3`, Confluence paths with `/rest/api`. */
export interface AtlassianSites {
  jira: string;
  confluence: string;
}

/**
 * One auth method (FR-1809). The client asks it for the `Authorization` header and the base URLs at each call,
 * so a method may refresh a token or find the cloud ID later.
 */
export interface AtlassianAuth {
  readonly method: string;
  /** The full value of the `Authorization` header. */
  header(): Promise<string>;
  sites(): Promise<AtlassianSites>;
}
