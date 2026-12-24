export declare function createFileStore(filePath: string): {
  getJson(key: string): Promise<any>;
  putJson(key: string, value: any, options?: { expirationTtl?: number }): Promise<void>;
  getText(key: string): Promise<string | null>;
  putText(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
};

export declare function createNodeHandler(env?: Record<string, any>): (req: any, res: any) => Promise<void>;

export declare function startNodeServer(options?: {
  port?: number;
  env?: Record<string, any>;
  dataFile?: string;
}): Promise<any>;
