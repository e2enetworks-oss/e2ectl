import { renderTirExternalIntegrationResult } from '../../../../src/tir/external-integration/formatter.js';

describe('integration formatter', () => {
  it('names each type as the console does', () => {
    const text = renderTirExternalIntegrationResult(
      {
        action: 'list',
        items: [
          { id: 1, name: 'hf', type: 'hugging-face' },
          { id: 2, name: 'gh', type: 'github' },
          { id: 3, name: 'wb', type: 'weights-biases' },
          { id: 4, name: 'reg', type: 'registry' }
        ]
      },
      false
    );
    expect(text).toContain('Hugging Face');
    expect(text).toContain('GitHub');
    expect(text).toContain('Weights & Biases');
    expect(text).toContain('registry');
  });

  it('points an empty list at create', () => {
    expect(
      renderTirExternalIntegrationResult({ action: 'list', items: [] }, false)
    ).toContain(
      'e2ectl tir external-integration create --type <type> --name <name>'
    );
  });

  it('shows the next deploy step after a Hugging Face create only', () => {
    const hf = renderTirExternalIntegrationResult(
      {
        action: 'create',
        items: [{ id: 812, name: 'hf-gated', type: 'hugging-face' }]
      },
      false
    );
    expect(hf).toBe(
      'Created Hugging Face external integration 812 (hf-gated). Hugging Face accepted the token.\nTo deploy a Hugging Face model with it, pass --hf-integration-id 812 to `e2ectl tir endpoint create`.\n'
    );
    expect(
      renderTirExternalIntegrationResult(
        {
          action: 'update',
          changed: true,
          items: [{ id: 9, name: 'ci', type: 'github' }]
        },
        false
      )
    ).toBe(
      'Updated GitHub external integration 9 (ci). GitHub accepted the token.\n'
    );
  });

  it('reports a delete and a cancelled delete', () => {
    const base = {
      action: 'delete' as const,
      integration_id: 812,
      waited: false as const
    };
    expect(
      renderTirExternalIntegrationResult({ ...base, cancelled: false }, false)
    ).toBe('Deleted external integration 812.\n');
    expect(
      renderTirExternalIntegrationResult({ ...base, cancelled: true }, false)
    ).toBe('Deletion cancelled.\n');
  });

  it('prints the result as stable JSON', () => {
    expect(
      JSON.parse(
        renderTirExternalIntegrationResult(
          {
            action: 'delete',
            cancelled: false,
            integration_id: 812,
            waited: false
          },
          true
        )
      )
    ).toEqual({
      action: 'delete',
      cancelled: false,
      integration_id: 812,
      waited: false
    });
  });
});
