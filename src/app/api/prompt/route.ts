import { NextRequest, NextResponse } from "next/server";
import { getBotSettings, getPromptExtras, logPanelPromptChange, setCustomPrompt } from "@/lib/db";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";

export async function GET() {
  const settings = getBotSettings();
  const customPrompt = settings.custom_prompt?.trim() ?? "";
  const extras = getPromptExtras();

  return NextResponse.json({
    prompt: customPrompt || SYSTEM_PROMPT,
    isDefault: !customPrompt,
    updatedAt: settings.updated_at,
    liveRules: extras.liveRules,
    recentChanges: extras.recentChanges,
  });
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as { prompt?: unknown; motivo?: unknown };
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  const motivo = typeof body.motivo === "string" && body.motivo.trim() ? body.motivo.trim() : "Editado desde el panel web";

  if (!prompt.trim()) {
    return NextResponse.json(
      { error: "El prompt no puede estar vacio" },
      { status: 400 },
    );
  }

  const prev = getBotSettings().custom_prompt ?? SYSTEM_PROMPT;
  const settings = setCustomPrompt(prompt);
  logPanelPromptChange(prev, settings.custom_prompt?.trim() || prompt, "jon (panel)", motivo);
  const extras = getPromptExtras();

  return NextResponse.json({
    ok: true,
    prompt: settings.custom_prompt?.trim() || SYSTEM_PROMPT,
    isDefault: false,
    updatedAt: settings.updated_at,
    liveRules: extras.liveRules,
    recentChanges: extras.recentChanges,
  });
}
