-- BidOps P0 精简表结构（5 表）
-- 本文件由 schema.prisma 生成，并追加 Prisma 无法表达的索引与触发器。
-- 用法：psql -d bidops -f schema-simple.sql
-- 说明：一个商机 = 一个投标项目；比价只看 supplier_quote.final_cost。

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "sys_user" (
    "id" BIGSERIAL NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "display_name" VARCHAR(64) NOT NULL,
    "role" VARCHAR(16) NOT NULL DEFAULT 'BIDDER',
    "status" SMALLINT NOT NULL DEFAULT 1,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sys_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunity" (
    "id" BIGSERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "project_code" VARCHAR(128),
    "source" VARCHAR(32) NOT NULL,
    "source_url" TEXT,
    "external_id" VARCHAR(128),
    "purchaser" VARCHAR(255),
    "agency" VARCHAR(255),
    "region_code" VARCHAR(32),
    "budget_amount" DECIMAL(18,2),
    "publish_at" TIMESTAMPTZ(3),
    "signup_deadline" TIMESTAMPTZ(3),
    "bid_deadline" TIMESTAMPTZ(3),
    "open_at" TIMESTAMPTZ(3),
    "deposit_required" BOOLEAN,
    "ca_required" BOOLEAN,
    "category_code" VARCHAR(64),
    "match_status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "stage" VARCHAR(24) NOT NULL DEFAULT 'NEW',
    "owner_id" BIGINT,
    "next_due_at" TIMESTAMPTZ(3),
    "files" JSONB NOT NULL DEFAULT '[]',
    "raw_text" TEXT,
    "parsed_json" JSONB,
    "parsed_at" TIMESTAMPTZ(3),
    "parse_model" VARCHAR(64),
    "parse_confidence" DECIMAL(5,4),
    "ai_missing" JSONB,
    "selected_quote_id" BIGINT,
    "bid_price" DECIMAL(18,2),
    "bid_files" JSONB NOT NULL DEFAULT '[]',
    "bid_result" VARCHAR(16),
    "bid_at" TIMESTAMPTZ(3),
    "remark" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "opportunity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "short_name" VARCHAR(64),
    "supplier_type" VARCHAR(16) NOT NULL DEFAULT 'TRADER',
    "credit_code" VARCHAR(32),
    "region_code" VARCHAR(32),
    "address" TEXT,
    "contact_name" VARCHAR(64),
    "contact_phone" VARCHAR(32),
    "categories" JSONB NOT NULL DEFAULT '[]',
    "regions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "capacity" DECIMAL(18,4),
    "moq" DECIMAL(18,4),
    "payment_terms" VARCHAR(128),
    "qualifications" JSONB NOT NULL DEFAULT '[]',
    "quote_count" INTEGER NOT NULL DEFAULT 0,
    "deal_count" INTEGER NOT NULL DEFAULT 0,
    "rating" DECIMAL(3,2),
    "blacklisted" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "remark" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_quote" (
    "id" BIGSERIAL NOT NULL,
    "opportunity_id" BIGINT NOT NULL,
    "supplier_id" BIGINT NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'CNY',
    "tax_included" BOOLEAN NOT NULL DEFAULT false,
    "freight_included" BOOLEAN NOT NULL DEFAULT false,
    "goods_cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "freight_cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "tax_cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "other_cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "final_cost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "items" JSONB NOT NULL DEFAULT '[]',
    "valid_until" DATE,
    "lead_days" INTEGER,
    "payment_terms" VARCHAR(128),
    "raw_file_path" TEXT,
    "status" VARCHAR(16) NOT NULL DEFAULT 'RECEIVED',
    "is_selected" BOOLEAN NOT NULL DEFAULT false,
    "selected_at" TIMESTAMPTZ(3),
    "selection_reason" TEXT,
    "entered_by" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operation_log" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT,
    "user_name" VARCHAR(64),
    "action" VARCHAR(64) NOT NULL,
    "biz_type" VARCHAR(32) NOT NULL,
    "biz_id" BIGINT,
    "summary" TEXT,
    "before_json" JSONB,
    "after_json" JSONB,
    "ip" VARCHAR(64),
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sys_user_username_key" ON "sys_user"("username");

-- CreateIndex
CREATE INDEX "sys_user_role_status_idx" ON "sys_user"("role", "status");

-- CreateIndex
CREATE INDEX "opportunity_match_status_idx" ON "opportunity"("match_status");

-- CreateIndex
CREATE INDEX "opportunity_stage_bid_deadline_idx" ON "opportunity"("stage", "bid_deadline");

-- CreateIndex
CREATE INDEX "opportunity_owner_id_stage_idx" ON "opportunity"("owner_id", "stage");

-- CreateIndex
CREATE INDEX "opportunity_project_code_idx" ON "opportunity"("project_code");

-- CreateIndex
CREATE INDEX "supplier_region_code_status_idx" ON "supplier"("region_code", "status");

-- CreateIndex
CREATE INDEX "supplier_blacklisted_idx" ON "supplier"("blacklisted");

-- CreateIndex
CREATE INDEX "supplier_name_idx" ON "supplier"("name");

-- CreateIndex
CREATE INDEX "supplier_quote_opportunity_id_final_cost_idx" ON "supplier_quote"("opportunity_id", "final_cost");

-- CreateIndex
CREATE INDEX "supplier_quote_supplier_id_created_at_idx" ON "supplier_quote"("supplier_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_quote_opportunity_id_supplier_id_round_key" ON "supplier_quote"("opportunity_id", "supplier_id", "round");

-- CreateIndex
CREATE INDEX "operation_log_biz_type_biz_id_created_at_idx" ON "operation_log"("biz_type", "biz_id", "created_at");

-- CreateIndex
CREATE INDEX "operation_log_user_id_created_at_idx" ON "operation_log"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "sys_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "sys_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ============================================================
-- 手工补充：Prisma 无法表达的部分
-- ============================================================

-- 同一平台同一条公告只入一次
CREATE UNIQUE INDEX IF NOT EXISTS uq_opportunity_source_ext
    ON opportunity (source, external_id)
    WHERE external_id IS NOT NULL;

-- 一个商机只能选一条报价
CREATE UNIQUE INDEX IF NOT EXISTS uq_quote_selected
    ON supplier_quote (opportunity_id)
    WHERE is_selected;

-- 商机指向最终选中的报价
ALTER TABLE opportunity
    ADD CONSTRAINT fk_opportunity_selected_quote
    FOREIGN KEY (selected_quote_id) REFERENCES supplier_quote(id)
    ON DELETE SET NULL;

-- 品类与覆盖地区检索
CREATE INDEX IF NOT EXISTS idx_supplier_categories
    ON supplier USING gin (categories jsonb_path_ops);
CREATE INDEX IF NOT EXISTS idx_supplier_regions
    ON supplier USING gin (regions);

-- 公告标题模糊搜索（可选）
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_opportunity_title_trgm
    ON opportunity USING gin (title gin_trgm_ops);

-- updated_at 自动更新
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_user_touch ON sys_user;
CREATE TRIGGER trg_user_touch BEFORE UPDATE ON sys_user
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS trg_opportunity_touch ON opportunity;
CREATE TRIGGER trg_opportunity_touch BEFORE UPDATE ON opportunity
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS trg_supplier_touch ON supplier;
CREATE TRIGGER trg_supplier_touch BEFORE UPDATE ON supplier
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS trg_quote_touch ON supplier_quote;
CREATE TRIGGER trg_quote_touch BEFORE UPDATE ON supplier_quote
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- 操作日志只追加（可选，按需开启）
-- CREATE OR REPLACE FUNCTION forbid_log_mutation() RETURNS trigger AS $$
-- BEGIN
--     RAISE EXCEPTION 'operation_log is append-only';
-- END;
-- $$ LANGUAGE plpgsql;
--
-- CREATE TRIGGER trg_log_no_update BEFORE UPDATE OR DELETE ON operation_log
--     FOR EACH ROW EXECUTE FUNCTION forbid_log_mutation();
