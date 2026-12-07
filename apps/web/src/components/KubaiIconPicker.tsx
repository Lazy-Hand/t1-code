import type { ProjectIconColor } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { filterKubaiIconNames } from "~/lib/kubaiIconCatalog";
import { cn } from "~/lib/utils";
import { PROJECT_ICON_COLORS, projectIconColorClassName } from "~/projectIconColors";
import { KubaiProjectIcon } from "./KubaiProjectIcon";
import { Input } from "./ui/input";
import { ScrollArea } from "./ui/scroll-area";

function iconLabel(name: string): string {
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function KubaiIconPicker(props: {
  readonly iconName: string;
  readonly color: ProjectIconColor;
  readonly disabled?: boolean;
  readonly showColorPicker?: boolean;
  readonly gridHeightClassName?: string;
  readonly onIconNameChange: (name: string) => void;
  readonly onColorChange?: (color: ProjectIconColor) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [query, setQuery] = useState("");
  const icons = filterKubaiIconNames(query);
  const selectedColorClassName = projectIconColorClassName(props.color);

  return (
    <div className="flex flex-col gap-2.5">
      {props.showColorPicker !== false && props.onColorChange ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Icon color`}>
          {PROJECT_ICON_COLORS.map((option) => (
            <button
              key={option.value}
              type="button"
              disabled={props.disabled}
              aria-label={resolve(option.label)}
              aria-pressed={props.color === option.value}
              className={cn(
                "flex size-6 items-center justify-center rounded-full border border-transparent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                props.color === option.value && "border-foreground/64",
              )}
              onClick={() => props.onColorChange?.(option.value)}
            >
              <span className={cn("size-4 rounded-full", option.swatchClassName)} />
            </button>
          ))}
        </div>
      ) : null}

      <Input
        type="text"
        role="searchbox"
        size="sm"
        disabled={props.disabled}
        value={query}
        aria-label={gt`Search Kubai icons`}
        placeholder={gt`Search Kubai icons`}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229)
            return;
          if (!query && !event.repeat) return;
          event.stopPropagation();
          setQuery("");
        }}
      />

      <div className={props.gridHeightClassName ?? "h-36"}>
        <ScrollArea scrollFade>
          {icons.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              <T>No icons found.</T>
            </p>
          ) : (
            <div className="grid grid-cols-8 gap-1 p-0.5 sm:grid-cols-10">
              {icons.map((name) => (
                <button
                  key={name}
                  type="button"
                  data-kubai-trigger=""
                  disabled={props.disabled}
                  aria-label={iconLabel(name)}
                  aria-pressed={props.iconName === name}
                  className={cn(
                    "flex aspect-square items-center justify-center rounded-md border border-transparent outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                    props.iconName === name && "border-border bg-accent",
                    selectedColorClassName,
                  )}
                  onClick={() => props.onIconNameChange(name)}
                >
                  <KubaiProjectIcon
                    name={name}
                    className={cn("size-5", selectedColorClassName)}
                    trigger="parent"
                  />
                </button>
              ))}
            </div>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}
