// Informativa privacy (art. 13 GDPR). Va aggiornata se cambiano dati raccolti, fornitori o tempi di conservazione.
import { ScrollView } from 'react-native';
import { Text } from '../components/Typo';
import { useTheme } from '../context/ThemeContext';
import { PRIVACY_CONTROLLER } from '../config';
import { spacing } from '../theme';

const contact = PRIVACY_CONTROLLER.name && PRIVACY_CONTROLLER.email
  ? `${PRIVACY_CONTROLLER.name}, ${PRIVACY_CONTROLLER.email}`
  : 'Non ancora indicato: chiedi i riferimenti a chi ti ha fornito l\'app prima di creare un account cloud.';

const SECTIONS = [
  ['Titolare del trattamento', contact],
  ['Account offline', 'Email, nome, veicoli, viaggi e rifornimenti restano solo su questo telefono. Il titolare non li riceve.'],
  ['Account cloud: quali dati', 'Email, nome, password (conservata solo come hash), veicoli, viaggi, rifornimenti e dati tecnici di accesso come data, ora e indirizzo IP.'],
  ['Perché li usiamo', 'Per creare l\'account, sincronizzare i dati e condividere i veicoli: è necessario per fornirti il servizio che chiedi (art. 6.1.b GDPR). Verifichiamo l\'email e registriamo gli accessi per proteggere gli account: è un nostro legittimo interesse (art. 6.1.f). Niente pubblicità, profilazione o decisioni automatizzate.'],
  ['Devi fornirli?', 'No: puoi usare l\'app offline. Senza email e nome però non è possibile creare l\'account cloud.'],
  ['Chi li riceve', 'Supabase, che ospita il database nell\'Unione Europea (Irlanda), e il fornitore usato per spedire le email con i codici. Alcuni fornitori possono trattare dati fuori dall\'UE con le garanzie previste dal GDPR, come le clausole contrattuali tipo: puoi chiederne copia al titolare. Per cercare e scaricare gli aggiornamenti l\'app contatta GitHub (USA), anche senza account: GitHub riceve il tuo indirizzo IP, nessun dato dell\'app. Chi condivide un veicolo con te vede il tuo nome e le attività di quel veicolo, non la tua email.'],
  ['Per quanto tempo', 'Finché tieni l\'account. Le registrazioni mai confermate vengono cancellate circa 7 giorni dopo l\'ultimo codice inviato. Veicoli, viaggi e rifornimenti che elimini vengono rimossi dal server dopo circa 90 giorni. Se elimini l\'account, account, profilo, viaggi e rifornimenti vengono cancellati subito dal database. I veicoli condivisi restano agli altri membri, e sui loro telefoni può restare una copia delle attività già sincronizzate; se non ci sono altri membri, vengono cancellati anche i veicoli. Log e copie di sicurezza dei fornitori scadono secondo i loro tempi.'],
  ['I tuoi diritti', 'Puoi chiedere accesso, rettifica, cancellazione, limitazione e portabilità dei dati e opporti al trattamento, scrivendo al titolare. Nell\'app puoi già cambiare email, esportare i dati (Service > Esporta CSV) ed eliminare l\'account (Profilo > Zona pericolosa). Puoi anche presentare reclamo al Garante per la protezione dei dati personali: www.garanteprivacy.it.'],
];

export default function PrivacyScreen() {
  const { colors } = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xl * 2 }}>
      {SECTIONS.map(([title, body]) => (
        <Text key={title} style={{ color: colors.text, fontSize: 14, lineHeight: 21, marginBottom: spacing.md }}>
          <Text style={{ fontWeight: '800', fontSize: 15 }}>{title}{'\n'}</Text>{body}
        </Text>
      ))}
    </ScrollView>
  );
}
