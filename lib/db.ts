import { PrismaClient } from "@prisma/client";
import type { Prisma } from "@prisma/client";

/**
 * Prisma 单例。
 * Next dev 热更新会重复求值模块，这里挂到 globalThis 上避免连接泄漏。
 * 生产环境使用 ECS 自建 MySQL，连接串与连接池由 DATABASE_URL 控制。
 */
const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "production" ? ["error"] : ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/** 事务客户端或普通客户端，Action 内部统一用这个类型写日志。 */
export type DbClient = PrismaClient | Prisma.TransactionClient;
