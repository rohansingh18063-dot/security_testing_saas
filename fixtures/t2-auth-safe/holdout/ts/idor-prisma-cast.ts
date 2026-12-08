import type { Request, Response } from 'express';
import { prisma } from '../db';

export async function getOrder(req: Request, res: Response) {
  const orderId = Number(req.params.orderId);
  const order = await prisma.order.findFirst({ where: { id: orderId, userId: req.user.id } });
  res.json(order);
}
