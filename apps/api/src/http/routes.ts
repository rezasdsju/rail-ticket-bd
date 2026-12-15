import { Router } from 'express';
import { healthRouter } from '../modules/platform/public.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
