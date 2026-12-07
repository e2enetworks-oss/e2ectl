import { AppError } from '../../../../src/core/errors.js';
import { explainKubernetesError } from '../../../../src/tir/kubernetes/checks.js';

function permissionHint(command: string): string {
  const explained = explainKubernetesError(
    new AppError('Forbidden', {
      code: 'TIR_FORBIDDEN',
      httpStatus: 403
    }),
    { command }
  ) as AppError;
  return explained.details.join(' ');
}

describe('tir kubernetes 403 permission hint', () => {
  it.each([
    ['create', 'create'],
    ['delete', 'delete'],
    ['node-pool-create', 'update'],
    ['node-pool-delete', 'update'],
    ['reserved-ip-attach', 'update'],
    ['reserved-ip-detach', 'update'],
    ['list', 'read'],
    ['get', 'read'],
    ['metric-list', 'read']
  ])('%s needs the %s permission', (command, permission) => {
    expect(permissionHint(command)).toBe(
      `This command needs the Kubernetes ${permission} permission in the project.`
    );
  });
});
