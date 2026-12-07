import { BotIcon } from "lucide-react";
import { createElement, lazy, Suspense } from "react";

const LazyKubaiIcon = lazy(() =>
  import("../lib/kubaiIconByName").then(({ kubaiIconByName }) => ({
    default: function KubaiIconView(props: {
      readonly name: string;
      readonly className?: string | undefined;
      readonly trigger?: "hover" | "parent" | "none" | undefined;
    }) {
      const Icon = kubaiIconByName(props.name);
      return Icon ? (
        createElement(Icon, {
          className: props.className,
          trigger: props.trigger ?? "hover",
        })
      ) : (
        <BotIcon className={props.className} />
      );
    },
  })),
);

export function KubaiProjectIcon(props: {
  readonly name: string;
  readonly className?: string | undefined;
  readonly trigger?: "hover" | "parent" | "none" | undefined;
}) {
  return (
    <Suspense fallback={<BotIcon className={props.className} />}>
      <LazyKubaiIcon
        name={props.name}
        className={props.className}
        {...(props.trigger === undefined ? {} : { trigger: props.trigger })}
      />
    </Suspense>
  );
}
