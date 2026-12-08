// API quirks:
// - The list holds only the tokens the caller made in this project.
// - Delete revokes the key on the MyAccount side first; if that fails the
//   token stays in this list.
import type { ApiEnvelope, ApiTransport } from '../../http/index.js';
import type { TirTokenApiItem } from './types.js';

const TOKENS_PATH = '/auth-token/';

export interface TirTokenClient {
  createToken(name: string): Promise<TirTokenApiItem>;
  deleteToken(tokenId: number): Promise<void>;
  listTokens(): Promise<TirTokenApiItem[]>;
}

export class TirTokenApiClient implements TirTokenClient {
  constructor(private readonly transport: ApiTransport) {}

  async createToken(name: string): Promise<TirTokenApiItem> {
    const response = await this.transport.post<ApiEnvelope<TirTokenApiItem>>(
      TOKENS_PATH,
      { body: { token_name: name } }
    );
    return response.data;
  }

  async deleteToken(tokenId: number): Promise<void> {
    await this.transport.delete(`${TOKENS_PATH}${tokenId}/`);
  }

  async listTokens(): Promise<TirTokenApiItem[]> {
    const response =
      await this.transport.get<ApiEnvelope<TirTokenApiItem[]>>(TOKENS_PATH);
    return response.data;
  }
}
