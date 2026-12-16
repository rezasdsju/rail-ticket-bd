// Must be imported before any src module that reaches config/env.ts.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.MONGODB_URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';
process.env.MONGODB_DB_NAME = process.env.MONGODB_DB_NAME ?? 'rail_ticket_bd_test';
process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS = '500';
