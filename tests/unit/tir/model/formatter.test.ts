import { renderTirModelResult } from '../../../../src/tir/model/formatter.js';
import type {
  TirModelCommandResult,
  TirModelItem
} from '../../../../src/tir/model/types.js';

const ITEM: TirModelItem = {
  bucket: { bucket_name: 'b', bucket_url: 's3://b/', endpoint: 'https://e' },
  created_at: 't',
  credential_hint: 'e2ectl tir model credential get 77',
  id: 77,
  model_type: 'custom',
  name: 'support-bot',
  score: { quality: 1 },
  status: 'ok',
  storage_type: 'managed',
  updated_at: 't2'
};

function render(result: unknown, json = false): string {
  return renderTirModelResult(result as TirModelCommandResult, json);
}

describe('model formatter', () => {
  it('renders list, get and create', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No model repositories'
    );
    expect(render({ action: 'list', items: [ITEM] })).toContain('support-bot');
    expect(render({ action: 'get', item: ITEM })).toContain('Credentials');
    expect(
      render({ action: 'get', item: { ...ITEM, credential_hint: undefined } })
    ).toContain('Name');
    expect(
      render({
        action: 'create',
        items: [{ ...ITEM, credential_hint: undefined }]
      })
    ).toContain('Created model repository');
    expect(render({ action: 'list', items: [ITEM] }, true)).toContain(
      '"action": "list"'
    );
  });

  it('labels each storage type', () => {
    for (const storage_type of [
      'managed',
      'e2e_s3',
      'external',
      'other',
      null
    ]) {
      expect(
        render({ action: 'get', item: { ...ITEM, storage_type } })
      ).toContain('Storage');
    }
  });

  it('renders delete, credential, objects', () => {
    expect(
      render({ action: 'delete', cancelled: true, model_id: 77 })
    ).toContain('cancelled');
    expect(
      render({ action: 'delete', cancelled: false, model_id: 77 })
    ).toContain('Deleted');
    expect(
      render({
        action: 'credential-get',
        item: {
          access_key: 'AK',
          bucket_name: 'b',
          bucket_url: 's3://b/',
          endpoint: 'https://e',
          secret_key: 'SK'
        },
        model_id: 77
      })
    ).toContain('mc alias set');
    expect(
      render({
        action: 'object-list',
        endpoint_id: 77,
        items: [],
        model_id: 77
      })
    ).toContain('empty');
    expect(
      render({
        action: 'object-list',
        endpoint_id: 77,
        items: [{ is_dir: true, last_modified: 't', name: 'dir', size: null }],
        model_id: 77
      })
    ).toContain('dir');
    expect(
      render({
        action: 'object-delete',
        cancelled: true,
        model_id: 1,
        object_name: 'x'
      })
    ).toContain('cancelled');
    expect(
      render({
        action: 'object-delete',
        cancelled: false,
        model_id: 1,
        object_name: 'x'
      })
    ).toContain('Deleted x');
  });

  it('prints a score as JSON and leaves an empty one blank', () => {
    expect(render({ action: 'list', items: [ITEM] })).toContain(
      '{"quality":1}'
    );
    const blank = render({ action: 'list', items: [{ ...ITEM, score: {} }] });
    expect(blank).toContain('support-bot');
    expect(blank).not.toContain('{}');
  });
});
