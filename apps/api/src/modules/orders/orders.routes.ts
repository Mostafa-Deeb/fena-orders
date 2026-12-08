import { Router } from 'express';
import * as orders from './orders.service.js';
import { createOrderSchema, listOrdersQuerySchema } from './orders.schemas.js';
import { requestRefund, startPayment } from '../payments/payments.service.js';

export const ordersRouter = Router();

ordersRouter.post('/quote', async (req, res) => {
  res.json(await orders.quote(createOrderSchema.parse(req.body)));
});

ordersRouter.post('/', async (req, res) => {
  const body = createOrderSchema.parse(req.body);
  const { order, created } = await orders.createOrder(body, req.header('Idempotency-Key') || undefined);
  // 201 for a new order, 200 when the same Idempotency-Key returns the order created earlier.
  res.status(created ? 201 : 200).json(order);
});

// One customer's orders (?email= is required), newest first. Returns { items, nextCursor }; pass nextCursor
// back as ?cursor= for the next page (null: last page).
ordersRouter.get('/', async (req, res) => {
  res.json(await orders.listOrders(listOrdersQuerySchema.parse(req.query)));
});

ordersRouter.get('/:id', async (req, res) => {
  res.json(await orders.getOrder(req.params.id));
});

// Starts a payment and returns the bank redirect URL. The result arrives later by webhook.
// 201 when a payment was started, 200 when one was already in progress (same link returned).
ordersRouter.post('/:id/payments', async (req, res) => {
  const { redirectUrl, created } = await startPayment(req.params.id);
  res.status(created ? 201 : 200).json({ redirectUrl });
});

// Requests a full refund. 202: accepted, processed by the worker (also when it was already requested).
ordersRouter.post('/:id/refund', async (req, res) => {
  await requestRefund(req.params.id);
  res.status(202).json({ accepted: true });
});
