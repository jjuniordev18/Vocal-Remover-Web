import type { Metadata } from "next";
import Link from "next/link";
import { SiteShell } from "@/components/site/site-shell";
import { BRAND, CONTACT_EMAIL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacidade",
  description:
    "O que roda no seu aparelho, o que o navegador baixa de fora (modelo de IA e motor WASM) e o que nunca sai do seu dispositivo no Vocal Remover Web.",
  alternates: { canonical: "/privacidade" },
  openGraph: {
    title: "Privacidade — Vocal Remover Web",
    description: "Seu áudio nunca é enviado para servidores. Entenda o que é baixado e o que fica só no seu aparelho.",
    url: "/privacidade",
    locale: "pt_BR",
    type: "website",
    images: [{ url: "/bg-hero.jpg", width: 1344, height: 768, alt: "Vocal Remover Web" }],
  },
  twitter: { card: "summary_large_image", title: "Privacidade — Vocal Remover Web", images: ["/bg-hero.jpg"] },
};

export default function PrivacidadePage() {
  return (
    <SiteShell>
      <article className="mx-auto max-w-3xl px-4 py-14">
        <h1 className="text-3xl font-black sm:text-4xl">Privacidade</h1>
        <p className="mt-3 text-sm" style={{ color: BRAND.muted }}>Última atualização: 1º de janeiro de 2027.</p>
        <div className="mt-6 space-y-5 leading-relaxed" style={{ color: BRAND.muted }}>
          <p>
            A promessa central do Vocal Remover Web é simples e verificável no comportamento do app:
            <strong style={{ color: BRAND.cream }}> o seu áudio nunca é enviado para servidores.</strong> Esta página
            explica, sem letra miúda, o que roda no seu aparelho, o que o navegador baixa de fora e o que
            fica guardado localmente.
          </p>

          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>O que roda só no seu aparelho</h2>
          <ul className="list-disc space-y-2 pl-6">
            <li>A leitura e decodificação dos arquivos que você abre (áudio e a faixa de áudio de vídeos MP4/MOV).</li>
            <li>A separação de voz e stems, tanto no motor de IA (HTDemucs) quanto no motor rápido DSP.</li>
            <li>A gravação da sua voz pelo microfone, quando você clica em gravar: a permissão só é pedida nessa hora, a voz é processada e salva só neste aparelho (IndexedDB) e nunca é enviada para servidores.</li>
            <li>A transcrição de letra com Whisper, o player, o mixer, os ajustes de tom/andamento e a exportação.</li>
            <li>Os seus projetos salvos: ficam no armazenamento do próprio navegador (IndexedDB), neste aparelho.</li>
          </ul>
          <p>
            Não há conta nem cadastro, e o site não recebe, não armazena e não tem acesso às suas músicas,
            letras ou projetos. Se você apagar os dados do site nas configurações do navegador, os projetos
            salvos são apagados junto — exporte antes o que quiser guardar.
          </p>

          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>O que o navegador baixa de fora</h2>
          <p>Para funcionar sem servidor de processamento, o navegador baixa apenas componentes do programa:</p>
          <ul className="list-disc space-y-2 pl-6">
            <li><strong style={{ color: BRAND.cream }}>Modelo de IA de separação</strong> (cerca de 164 MB), baixado do Hugging Face na primeira separação com IA e guardado em cache no navegador.</li>
            <li><strong style={{ color: BRAND.cream }}>Motor de execução WASM</strong> do ONNX Runtime, baixado da rede de distribuição jsDelivr.</li>
            <li><strong style={{ color: BRAND.cream }}>Modelo de transcrição Whisper</strong>, também do Hugging Face, somente se você usar o recurso de letra.</li>
          </ul>
          <p>
            Esses downloads são arquivos do programa vindo para o seu aparelho — nenhum arquivo seu vai junto.
            Como em qualquer download na web, o serviço que entrega o arquivo enxerga o endereço IP da conexão,
            como acontece ao abrir qualquer site. As fontes tipográficas da página são servidas pelo próprio site.
          </p>

          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>Cookies, medição e anúncios</h2>
          <p>
            Nesta fase, o site não usa cookies de rastreamento, não carrega ferramenta de analytics e não exibe
            anúncios. As únicas informações guardadas são as suas preferências do estúdio e os projetos, no
            armazenamento local do navegador. Se um dia entrarem medição de visitas ou anúncios (para manter a
            ferramenta gratuita), eles ficarão fora da área de trabalho, esta página será atualizada antes e,
            quando a lei exigir, haverá pedido de consentimento antes de qualquer carregamento.
          </p>

          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>Seus arquivos e direitos autorais</h2>
          <p>
            Use apenas músicas e vídeos que você tem direito de usar. A ferramenta processa localmente e não
            distribui conteúdo de ninguém; a responsabilidade pelo uso do material e do resultado (por exemplo,
            publicar um karaokê) é de quem usa.
          </p>

          <h2 className="pt-2 text-xl font-bold" style={{ color: BRAND.cream }}>Contato sobre privacidade</h2>
          <p>
            Dúvida ou pedido relacionado a esta política: escreva para{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="underline" style={{ color: BRAND.orange }}>{CONTACT_EMAIL}</a>{" "}
            ou veja a <Link href="/contato" className="underline" style={{ color: BRAND.orange }}>página de contato</Link>.
          </p>
        </div>
      </article>
    </SiteShell>
  );
}
