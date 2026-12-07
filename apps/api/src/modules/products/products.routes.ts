import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { listProducts } from './products.repository.js';

export const productsRouter = Router();

productsRouter.get('/', async (_req, res) => {
  res.json(await listProducts(pool));
});
