export default function LandingPage() {
  return <main className="mx-auto max-w-3xl space-y-8 px-6 pb-12 pt-safe-4 text-white">
    <h1 className="text-4xl font-black">Nexus Social</h1>
    <p>Suivez l’actualité, découvrez les sorties locales près de chez vous et échangez avec vos amis.</p>
    <div className="flex flex-wrap gap-3"><a className="rounded-full bg-white px-5 py-2 font-semibold text-black" href="/register">Créer un compte</a><a className="rounded-full border border-white/20 px-5 py-2" href="/login">Se connecter</a></div>
    <section><h2 className="text-xl font-bold">Sorties locales</h2><p className="text-zinc-300">Repérez les événements à venir et partagez vos projets de sortie.</p></section>
    <section><h2 className="text-xl font-bold">Actualités et échanges en direct</h2><p className="text-zinc-300">Suivez les publications de votre communauté et retrouvez vos amis dans la messagerie.</p></section>
  </main>;
}
