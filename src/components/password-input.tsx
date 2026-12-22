"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn, IconButton, Input } from "./ui";

/** Password field with a button that shows or hides what was typed. Starts hidden. */
export function PasswordInput({ className, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        {...props}
        disabled={disabled}
        type={visible ? "text" : "password"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        // Edge draws its own reveal button, which would sit next to ours.
        className={cn("pr-11 [&::-ms-reveal]:hidden", className)}
      />
      <IconButton
        label={visible ? "Hide password" : "Show password"}
        aria-controls={props.id}
        disabled={disabled}
        onClick={() => setVisible((v) => !v)}
        className="absolute right-1 top-1"
      >
        {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </IconButton>
    </div>
  );
}
