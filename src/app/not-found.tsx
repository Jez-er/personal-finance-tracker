import Link from "next/link";
import { Empty } from "@/components/common";

export default function NotFound() {
  return <Empty title="Такої сторінки немає"><Link className="underline" href="/">Повернутися до огляду</Link></Empty>;
}
