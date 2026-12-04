import { renderEosResult } from '../../../../src/myaccount/eos/formatter.js';

describe('renderEosResult', () => {
  it('says a delete the user turned down was cancelled', () => {
    expect(
      renderEosResult(
        { action: 'bucket-delete', cancelled: true, name: 'e2ectl-test' },
        false
      )
    ).toBe('Deletion cancelled.\n');
    expect(
      renderEosResult(
        { access_key: 'AKEXAMPLE', action: 'key-delete', cancelled: true },
        false
      )
    ).toBe('Deletion cancelled.\n');
  });

  it('says so when a list is empty', () => {
    expect(renderEosResult({ action: 'key-list', items: [] }, false)).toBe(
      'No access keys found.\n'
    );
    expect(
      renderEosResult(
        { action: 'access-grant', bucket: 'e2ectl-test', items: [] },
        false
      )
    ).toBe('No keys have access to bucket e2ectl-test.\n');
  });

  it('leaves the endpoint blank when E2E sends none', () => {
    expect(
      renderEosResult(
        {
          action: 'key-create',
          endpoint: null,
          key: {
            access_key: 'AKEXAMPLE',
            disabled: false,
            id: 77,
            name: 'ci2026',
            secret_key: 'new-secret'
          }
        },
        false
      )
    ).toContain('Endpoint:   \n');
  });

  it('prints the result as stable JSON under --json', () => {
    expect(
      renderEosResult(
        { action: 'bucket-delete', cancelled: true, name: 'e2ectl-test' },
        true
      )
    ).toBe(
      '{\n  "action": "bucket-delete",\n  "cancelled": true,\n  "name": "e2ectl-test"\n}\n'
    );
  });
});
