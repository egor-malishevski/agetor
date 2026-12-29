import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { cliProxySuggestions } from "../../../shared/cliproxy.ts";

export function CliProxyField({ value, onChange, disabled, customHome }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  customHome: boolean;
}) {
  const id = useId();
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    if (customHome) return;
    let active = true;
    void api.listAgentModels().then((catalog) => {
      if (active) setModels(cliProxySuggestions(catalog.opencode ?? []));
    }).catch(() => {
      if (active) setModels([]);
    });
    return () => { active = false; };
  }, [customHome]);

  return (
    <div className="space-y-2 rounded-md border border-border/60 p-3">
      <label htmlFor={id} className="text-xs font-medium">CLIProxyAPI default model</label>
      {!customHome && models.length > 0 && (
        <Select
          aria-label="Detected CLIProxyAPI models"
          value={models.includes(value) ? value : ""}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="" disabled>Choose from OpenCode</option>
          {models.map((model) => <option key={model} value={model}>{model}</option>)}
        </Select>
      )}
      <Input
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="font-mono text-xs"
        placeholder="provider/model"
        autoComplete="off"
        spellCheck={false}
      />
      <p className="text-[11px] leading-snug text-muted-foreground">
        Enter a provider/model ID configured in {customHome ? "this OpenCode home" : "OpenCode"}.
        This harness uses that provider’s models and credentials. Keep your API key in OpenCode.
      </p>
    </div>
  );
}
