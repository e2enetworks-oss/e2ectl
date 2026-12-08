import { TirTokenApiClient } from '../../../../src/tir/token/client.js';
import { createStubTransport } from '../../../helpers/stub-transport.js';

describe('TirTokenApiClient', () => {
  it('uses the auth-token routes', async () => {
    const { calls, transport } = createStubTransport({});
    const client = new TirTokenApiClient(transport);

    await client.listTokens();
    await client.createToken('ci');
    await client.deleteToken(3);

    expect(calls).toEqual([
      { method: 'GET', options: undefined, path: '/auth-token/' },
      {
        method: 'POST',
        options: { body: { token_name: 'ci' } },
        path: '/auth-token/'
      },
      { method: 'DELETE', options: undefined, path: '/auth-token/3/' }
    ]);
  });
});
