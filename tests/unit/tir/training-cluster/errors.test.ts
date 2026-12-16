import { AppError } from '../../../../src/core/errors.js';
import {
  rewriteTrainingError,
  withDoneIds,
  type TrainingErrorContext
} from '../../../../src/tir/training-cluster/errors.js';

const CONTEXT: TrainingErrorContext = {
  id: 501,
  location: 'Delhi',
  name: 'llm-train',
  projectId: '4242'
};

function apiError(message: string, apiErrors: unknown = message): AppError {
  return new AppError(message, {
    apiErrors,
    code: 'API_REQUEST_FAILED',
    httpStatus: 400,
    suggestion: 'raw'
  });
}

function codeOf(error: unknown): string {
  return (error as AppError).code;
}

describe('rewriteTrainingError', () => {
  it('returns anything that is not an AppError unchanged', () => {
    const plain = new Error('boom');
    expect(rewriteTrainingError(plain, CONTEXT)).toBe(plain);
  });

  it('rewrites a forbidden reply with the role and location text', () => {
    const error = new AppError('refused', { code: 'TIR_FORBIDDEN' });
    expect(rewriteTrainingError(error, CONTEXT)).toMatchObject({
      code: 'TIR_FORBIDDEN',
      message: expect.stringContaining('project 4242')
    });
  });

  it('names the free limit when the reply gives a number and when it does not', () => {
    const withLimit = new AppError('refused', {
      apiErrors: 'exceeded free resource limit of 4 running nodes',
      code: 'TIR_FREE_LIMIT'
    });
    expect(rewriteTrainingError(withLimit, CONTEXT)).toMatchObject({
      message: expect.stringContaining('limit of 4 running containers')
    });

    const withoutLimit = new AppError('exceeded free resource limit', {
      code: 'TIR_FREE_LIMIT'
    });
    expect(rewriteTrainingError(withoutLimit, CONTEXT)).toMatchObject({
      message: expect.stringContaining('limit of running containers')
    });
  });

  it('leaves a reply no rule recognises unchanged', () => {
    const error = apiError('something else entirely');
    expect(rewriteTrainingError(error, CONTEXT)).toBe(error);
  });

  const cases: [string, string][] = [
    ['Cluster does not exist', 'TIR_NOT_FOUND'],
    [
      'a cluster with the same name already exists',
      'TIR_TRAINING_CLUSTER_NAME_TAKEN'
    ],
    ['bad "chart_version" value', 'TIR_TRAINING_CLUSTER_UNAVAILABLE'],
    [
      'this version is no longer supported',
      'TIR_TRAINING_CLUSTER_RETIRED_VERSION'
    ],
    ['No active Slurm configuration here', 'TIR_TRAINING_CLUSTER_UNAVAILABLE'],
    ['Cluster creation failed', 'TIR_TRAINING_CLUSTER_CREATE_FAILED'],
    ['Inventory not available', 'TIR_NO_CAPACITY'],
    ['Cluster SKUs not found', 'TIR_NO_CAPACITY'],
    ['sku_item_price_id is wrong', 'TIR_TRAINING_CLUSTER_PLAN_UNAVAILABLE'],
    ['Insufficient Credits', 'TIR_INSUFFICIENT_CREDIT'],
    [
      'image_version_id: missing or invalid',
      'TIR_TRAINING_CLUSTER_IMAGE_UNAVAILABLE'
    ],
    ['VPC IP Attach is currently in progress', 'TIR_TRAINING_CLUSTER_BUSY'],
    ['Failed to update cluster on infrastructure', 'TIR_WRITE_UNCERTAIN'],
    ['Node labelling failure', 'TIR_WRITE_UNCERTAIN'],
    [
      'Failed to fetch jobs from Slurm',
      'TIR_TRAINING_CLUSTER_SCHEDULER_UNAVAILABLE'
    ],
    ['Node does not belong to this cluster', 'TIR_NOT_FOUND'],
    ['node is already rebooting', 'TIR_TRAINING_CLUSTER_NODE_NOT_REBOOTABLE'],
    ['Failed to trigger node reboot', 'API_REQUEST_FAILED'],
    ['Storage is not currently mounted', 'TIR_NOT_FOUND'],
    [
      'volume is used for persistent login',
      'TIR_TRAINING_CLUSTER_LOGIN_HOME_VOLUME'
    ],
    [
      'not found or not allowed to be mount',
      'TIR_TRAINING_CLUSTER_STORAGE_UNUSABLE'
    ]
  ];

  it.each(cases)('maps %s to %s', (message, code) => {
    expect(codeOf(rewriteTrainingError(apiError(message), CONTEXT))).toBe(code);
  });

  it('drops the raw API text on internal rules', () => {
    const rewritten = rewriteTrainingError(
      apiError('this version is no longer supported'),
      CONTEXT
    );
    expect(rewritten).toMatchObject({
      apiErrors: undefined,
      code: 'TIR_TRAINING_CLUSTER_RETIRED_VERSION'
    });
    expect((rewritten as AppError).details).toEqual([]);
  });

  it('keeps the status on a rewrite that has one', () => {
    const rewritten = rewriteTrainingError(
      apiError('this version is no longer supported'),
      CONTEXT
    );
    expect((rewritten as AppError).httpStatus).toBe(400);
  });

  it('builds a not-found message without an id when the context has none', () => {
    const rewritten = rewriteTrainingError(apiError('Cluster does not exist'), {
      location: 'Delhi',
      projectId: '4242'
    });
    expect((rewritten as AppError).message).toBe(
      'Training cluster  is not in project 4242 (Delhi).'
    );
  });
});

describe('a training cluster write with an unknown outcome', () => {
  it('is never called a refusal, and shows no API text', () => {
    const error = new AppError('x with the same name already exists', {
      apiErrors: 'x with the same name already exists',
      code: 'TIR_WRITE_UNCERTAIN',
      httpStatus: 500
    });
    const context = { location: 'Delhi', projectId: '2' };
    expect(rewriteTrainingError(error, context)).toMatchObject({
      apiErrors: undefined,
      code: 'TIR_WRITE_UNCERTAIN',
      message: 'TIR did not confirm the change. It may have gone through.',
      suggestion: expect.stringContaining('training-cluster list') as string
    });
    expect(rewriteTrainingError(error, { ...context, id: 7 })).toMatchObject({
      suggestion: expect.stringContaining('training-cluster get 7') as string
    });
  });
});

describe('withDoneIds', () => {
  it('returns anything that is not an AppError unchanged', () => {
    const plain = new Error('boom');
    expect(withDoneIds(plain, [1])).toBe(plain);
  });

  it('keeps the ids changed before the failure and the error fields', () => {
    const error = new AppError('failed', {
      apiErrors: { detail: 'x' },
      code: 'TIR_WRITE_UNCERTAIN',
      details: ['one'],
      exitCode: 3,
      httpStatus: 500,
      suggestion: 'retry'
    });
    expect(withDoneIds(error, [5, 6])).toMatchObject({
      apiErrors: { detail: 'x' },
      code: 'TIR_WRITE_UNCERTAIN',
      details: ['one'],
      doneIds: [5, 6],
      exitCode: 3,
      httpStatus: 500,
      suggestion: 'retry'
    });
  });

  it('omits status and suggestion when the error has none', () => {
    const rewritten = withDoneIds(
      new AppError('failed', { code: 'API_REQUEST_FAILED' }),
      [1]
    ) as AppError;
    expect(rewritten.doneIds).toEqual([1]);
    expect(rewritten.httpStatus).toBeUndefined();
    expect(rewritten.suggestion).toBeUndefined();
  });
});
