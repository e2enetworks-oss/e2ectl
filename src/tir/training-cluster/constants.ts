// Statuses shared by the training cluster commands.

// The console offers each change only in these statuses.
export const RUNNING = ['running'];
export const NODE_STATUSES = [
  'initializing_worker_nodes',
  'health_check_running',
  'running'
];
// Jobs, monitoring and logs.
export const JOB_STATUSES = ['health_check_running', 'running'];
// The console offers Reconfigure Cluster from Creating until Running.
export const RECONFIGURE_STATUSES = ['creating', ...NODE_STATUSES];
