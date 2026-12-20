import { Link } from "react-router-dom";

const pages = {
  "/mentions-legales": ["Mentions légales", [
    ["Édition", "Nexus Social est édité par Meriç. Le contact publié pour le service est merickoken54@gmail.com."],
    ["Hébergement", "Le site et son API sont hébergés sur Cloudflare Workers. Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis. Les données applicatives sont stockées dans MongoDB Atlas."],
  ]],
  "/confidentialite": ["Politique de confidentialité", [
    ["Responsable et contact", "Meriç édite Nexus Social. Pour exercer vos droits ou poser une question, écrivez à merickoken54@gmail.com."],
    ["Données et finalités", "Nous utilisons les données de compte, les publications, les messages et les interactions pour fournir le service demandé. Les sessions, la confirmation par e-mail, la lutte contre les abus et la modération répondent aux besoins de sécurité et aux intérêts légitimes du service, sous réserve de la mise en balance applicable. Les traitements imposés par la loi s’appuient sur les obligations légales correspondantes. La mesure facultative et la publicité s’appuient sur vos choix de consentement."],
    ["Destinataires", "Cloudflare fournit l’hébergement et le réseau. MongoDB Atlas héberge les données, Cloudinary les médias et Brevo expédie les e-mails. PostHog intervient pour la mesure autorisée et Google AdSense pour la publicité autorisée. OpenAgenda fournit des données événementielles et Open-Meteo les prévisions. BigDataCloud sert à déterminer la ville à partir de la position demandée, et ESPN et WWE fournissent des données sportives. Les données accessibles publiquement dépendent de la visibilité du profil et de la publication."],
    ["Conservation", "Les sessions d’authentification expirent au bout de sept jours. Les codes e-mail ont une validité de dix minutes. Le choix cookies est mémorisé environ six mois, comme les preuves de consentement. Les données de compte et les contenus sont utilisés pendant la vie du compte. L’effacement déclenche la suppression des données et médias rattachés au compte, avec reprise en cas d’échec technique. Certains éléments peuvent être conservés si une obligation légale le justifie."],
    ["Transferts", "Selon les services et leur configuration, des données peuvent être traitées hors de l’Espace économique européen. Les informations sur les pays, les prestataires et les garanties applicables peuvent être demandées au contact indiqué ci-dessus."],
    ["Vos droits", "Vous pouvez demander l’accès, la rectification, l’effacement, la limitation et, lorsque les conditions sont réunies, la portabilité ou l’opposition. Vous pouvez retirer vos consentements à tout moment. L’export et la suppression sont accessibles depuis les réglages. Vous pouvez déposer une réclamation auprès de la CNIL."],
  ]],
  "/cgu": ["Conditions générales d’utilisation", [
    ["Accès au service", "Nexus Social permet de publier, d’échanger et de découvrir des sorties. L’inscription est réservée aux personnes âgées d’au moins 15 ans. Vous devez fournir des informations exactes et garder vos identifiants confidentiels."],
    ["Publications", "Vous restez titulaire des droits sur vos contenus. En publiant, vous autorisez leur stockage et leur affichage par Nexus Social suivant les paramètres de visibilité, pour fournir le service. Publiez uniquement des éléments que vous avez le droit de diffuser et respectez la vie privée des autres."],
    ["Règles de conduite", "Le harcèlement, les menaces, les contenus illicites, l’usurpation d’identité et le spam sont interdits. Vous pouvez signaler une publication depuis son menu ou contacter le service à merickoken54@gmail.com. Un contenu ou un compte peut faire l’objet d’une mesure de modération. Pour demander un réexamen, contactez le service en indiquant la décision concernée."],
    ["Sorties et sources externes", "Les horaires et informations importés peuvent changer. Consultez l’annonce officielle avant de vous déplacer. Les tiers gèrent leurs sites, événements et éventuelles réservations."],
    ["Fin d’utilisation", "Vous pouvez cesser d’utiliser le service et demander la suppression de votre compte dans les réglages. Les droits impératifs de l’utilisateur restent applicables."],
  ]],
  "/cookies": ["Cookies et traceurs", [
    ["Essentiels", "Le stockage local permet notamment de rester connecté et de mémoriser les choix. Ces fonctions sont nécessaires au service demandé."],
    ["Mesure et publicité", "Vous pouvez autoriser séparément la mesure avec PostHog et le temps d’écran, ainsi que la publicité avec Google AdSense. Les options facultatives sont désactivées par défaut. La localisation météo et celle du compositeur sont demandées au moment où vous utilisez les commandes prévues à cet effet."],
    ["Durée et preuve", "Le choix est conservé dans ce navigateur pendant environ six mois. La preuve contient un identifiant de décision, la version de la bannière, les finalités sélectionnées et l’horodatage, sans identifiant de compte pour les nouvelles décisions."],
    ["Modifier les choix", "Le bouton Gérer mes cookies permet de modifier ou de retirer vos choix, sans fermer votre compte."],
  ]],
};
export const legalLinks = [["/mentions-legales","Mentions légales"],["/confidentialite","Confidentialité"],["/cgu","CGU"],["/cookies","Cookies"]];
export function LegalFooter() {
  return <footer className="flex flex-wrap justify-center gap-3 bg-black p-5 text-xs text-zinc-300">
    {legalLinks.map(([url,label])=><Link className="hover:underline" key={url} to={url}>{label}</Link>)}
    <button className="text-cyan-300 hover:underline" onClick={()=>window.dispatchEvent(new Event("nexus-manage-cookies"))}>Gérer mes cookies</button>
  </footer>;
}
export default function LegalPage({ path }) {
  const [title, sections] = pages[path];
  return <main className="mx-auto max-w-3xl space-y-6 bg-black px-5 pb-12 pt-safe-4 text-white">
    <Link to="/" className="text-cyan-300">Nexus Social</Link><h1 className="text-3xl font-bold">{title}</h1>
    {sections.map(([heading,body])=><section key={heading}><h2 className="mb-2 text-lg font-bold">{heading}</h2><p className="text-zinc-300">{body}</p></section>)}
    {path==="/confidentialite" && <a className="text-cyan-300 underline" href="https://www.cnil.fr/fr/plaintes">Déposer une plainte auprès de la CNIL</a>}
  </main>;
}
