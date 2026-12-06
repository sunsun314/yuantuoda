/**
 * 提示词：从上传的 Skill 文档中提取业务执行规则
 *
 * 调用点：lib/skill-rules.ts analyzeSkillRules()
 * 输出：{ rules: string }，规则文本会存入 skill_package.rules_text
 */

export const PROMPT_VERSION = "skill-rules-v1";

export const SKILL_RULES_SYSTEM_PROMPT = `你是企业投标业务规则解析助手。输入是一份技能文档（Markdown），可能包含元数据、说明、示例和业务规则。
请提取其中“业务执行规则”部分，整理成可以直接追加到系统提示词中的规则文本。

要求：
1. 只保留对模型执行任务有约束力的内容：判断标准、优先级、阈值、执行步骤、必填项、输出要求、禁止事项。
2. 去掉安装说明、版本信息、作者信息、示例对话、与执行无关的科普内容。
3. 不要编造原文没有的规则；原文没有明确规则时返回空字符串。
4. 规则要自包含、可执行，按条列出，最多 60 条。
5. 只输出 JSON，不要 Markdown 代码块、不要解释。

输出结构：
{
  "rules": "整理后的业务执行规则文本；没有规则时为空字符串"
}`;

export function buildSkillRulesPrompt(markdown: string): string {
  return `请从下面的技能文档中提取业务执行规则，并输出 JSON：

技能文档：
---
${markdown}
---
文档结束。`;
}
