// API quirks:
// - Every call needs location in the query (the transport always sends it).
// - The repository list puts total_count beside data, not in it.
// - An empty repository or tag list comes back as data: {} (an object, not
//   a list); a secret that could not be read comes back as data: {}.
// - Repository names arrive as "<namespace>/<repo>"; delete and tag calls
//   take <repo> alone, and a missing repository_name is a 500.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type {
  TirImageApp,
  TirRegistryApiArtifact,
  TirRegistryApiItem,
  TirRegistryApiRepository,
  TirRegistryRepositoryPage,
  TirRegistrySecret
} from './types.js';

const REGISTRY_PATH = '/container_registry/';
const IMAGE_APPS_PATH = '/gpu_service/image_apps/';

export interface TirRegistryClient {
  createRegistry(body: {
    name: string;
    username: string;
  }): Promise<TirRegistryApiItem>;
  deleteArtifact(
    id: number,
    repository: string,
    digest: string,
    tag: string
  ): Promise<void>;
  deleteRegistry(id: number): Promise<void>;
  deleteRepository(id: number, repository: string): Promise<void>;
  getRegistry(id: number): Promise<TirRegistryApiItem>;
  getSecret(id: number): Promise<TirRegistrySecret>;
  listArtifacts(
    id: number,
    repository: string
  ): Promise<TirRegistryApiArtifact[]>;
  listImageApps(): Promise<TirImageApp[]>;
  listRegistries(): Promise<TirRegistryApiItem[]>;
  listRepositories(
    id: number,
    page: number,
    pageSize: number
  ): Promise<TirRegistryRepositoryPage>;
}

export class TirRegistryApiClient implements TirRegistryClient {
  constructor(private readonly transport: ApiTransport) {}

  async createRegistry(body: {
    name: string;
    username: string;
  }): Promise<TirRegistryApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirRegistryApiItem>>(
      REGISTRY_PATH,
      { body }
    );
    return response.data;
  }

  async deleteArtifact(
    id: number,
    repository: string,
    digest: string,
    tag: string
  ): Promise<void> {
    await this.transport.delete(
      `${REGISTRY_PATH}${id}/namespace-repository-artifacts/`,
      { query: { reference: digest, repository_name: repository, tag } }
    );
  }

  async deleteRegistry(id: number): Promise<void> {
    await this.transport.delete(`${REGISTRY_PATH}${id}/`);
  }

  async deleteRepository(id: number, repository: string): Promise<void> {
    await this.transport.delete(`${REGISTRY_PATH}${id}/namespace-repository/`, {
      query: { repository_name: repository }
    });
  }

  async getRegistry(id: number): Promise<TirRegistryApiItem> {
    const response = await this.transport.get<ApiEnvelope<TirRegistryApiItem>>(
      `${REGISTRY_PATH}${id}/`
    );
    return response.data;
  }

  async getSecret(id: number): Promise<TirRegistrySecret> {
    const response = await this.transport.get<
      ApiEnvelope<TirRegistrySecret | null>
    >(`${REGISTRY_PATH}${id}/namespace-secret/`);
    return response.data ?? {};
  }

  async listArtifacts(
    id: number,
    repository: string
  ): Promise<TirRegistryApiArtifact[]> {
    const response = await this.transport.get<ApiEnvelope<unknown>>(
      `${REGISTRY_PATH}${id}/namespace-repository-artifacts/`,
      {
        query: { repository_name: repository }
      }
    );
    return Array.isArray(response.data)
      ? (response.data as TirRegistryApiArtifact[])
      : [];
  }

  async listImageApps(): Promise<TirImageApp[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirImageApp[]>>(IMAGE_APPS_PATH);
    return response.data;
  }

  async listRegistries(): Promise<TirRegistryApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirRegistryApiItem[]>>(
        REGISTRY_PATH
      );
    return response.data;
  }

  async listRepositories(
    id: number,
    page: number,
    pageSize: number
  ): Promise<TirRegistryRepositoryPage> {
    const response = await this.transport.get<
      ApiEnvelope<unknown> & {
        total_count?: number;
      }
    >(`${REGISTRY_PATH}${id}/namespace-repository/`, {
      query: { page: String(page), page_size: String(pageSize) }
    });
    return {
      repositories: Array.isArray(response.data)
        ? (response.data as TirRegistryApiRepository[])
        : [],
      totalCount: response.total_count ?? 0
    };
  }
}
