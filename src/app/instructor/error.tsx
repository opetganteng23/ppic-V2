"use client";

import { ErrorView } from "@/components/states/error-view";

export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorView error={error} retry={retry} homeHref="/instructor" />;
}
