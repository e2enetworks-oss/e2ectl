import {
  droppedSshKeys,
  sshKeyIds,
  sshKeysDroppedError,
  sshKeysNotAppliedError
} from '../../../../src/tir/notebook/index.js';
import { EXIT_CODES } from '../../../../src/core/errors.js';

describe('sshKeyIds', () => {
  it('reads the ids and treats a missing or null list as empty', () => {
    expect(
      sshKeyIds({
        id: 4821,
        name: 'train-1',
        ssh_keys: [
          { label: 'laptop', pk: 77, ssh_key: 'ssh-ed25519 AAAA laptop' },
          { label: 'desk', pk: 78, ssh_key: 'ssh-ed25519 AAAA desk' }
        ],
        status: 'ready'
      })
    ).toEqual([77, 78]);
    expect(
      sshKeyIds({ id: 4821, name: 'train-1', ssh_keys: null, status: 'ready' })
    ).toEqual([]);
    expect(sshKeyIds({ id: 4821, name: 'train-1', status: 'ready' })).toEqual(
      []
    );
  });
});

describe('droppedSshKeys', () => {
  it('keeps only the keys that were neither asked for nor still there', () => {
    expect(droppedSshKeys([77, 702, 78], new Set([77, 78]), [])).toEqual([702]);
    expect(droppedSshKeys([77, 702], new Set([77]), [702])).toEqual([]);
    expect(droppedSshKeys([77], new Set([77]), [])).toEqual([]);
  });
});

describe('sshKeysDroppedError', () => {
  it('speaks about one key in the singular', () => {
    const error = sshKeysDroppedError(4821, 'container', [702]);

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      exitCode: EXIT_CODES.general,
      message:
        'SSH key 702 was on container 4821 before the change and is gone now.',
      suggestion: 'Ask the owner of SSH key 702 to attach it again.'
    });
  });

  it('speaks about several keys in the plural', () => {
    const error = sshKeysDroppedError(4821, 'VM', [702, 703]);

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_DROPPED',
      message:
        'SSH keys 702, 703 were on VM 4821 before the change and are gone now.',
      suggestion: 'Ask the owner of SSH keys 702, 703 to attach them again.'
    });
  });
});

describe('sshKeysNotAppliedError', () => {
  it('speaks about one key in the singular', () => {
    const error = sshKeysNotAppliedError(4821, 'container', [78]);

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_NOT_APPLIED',
      exitCode: EXIT_CODES.general,
      message: 'SSH key 78 did not land on container 4821.',
      suggestion: 'Check `e2ectl tir ssh-key list`, then run the command again.'
    });
  });

  it('speaks about several keys in the plural', () => {
    const error = sshKeysNotAppliedError(4821, 'VM', [78, 79]);

    expect(error).toMatchObject({
      code: 'TIR_SSH_KEY_NOT_APPLIED',
      message: 'SSH keys 78, 79 did not land on VM 4821.'
    });
  });
});
