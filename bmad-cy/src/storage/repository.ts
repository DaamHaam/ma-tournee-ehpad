import { hasTestContent, type TestRecord, type TestType } from '../domain/tinetti'
import { hasFlexContent, type FlexInput } from '../domain/marcheEquilibre'
import { hasFormContent, type BilanForm } from '../domain/catalog'
import { db, PRIVATE_SETTINGS, type OrderTemplate, type Setting, type TourDatabase } from './database'
import { applyOrder, careDefaults, doctorKey, DURATION_UNITS, effectivePrescriptionEnd, hasTrace, identityKey, identityOf, localDate, parseDate, plannedOn, SEPARATORS, toggleDate, toggleSession, validDate, type Day, type Doctor, type Entry, type Identity, type Mood, type Patient, type NsTest, type PatientCare } from '../domain/model'
export type BilanSnapshot = Pick<Entry, 'bilan' | 'bilanHtml' | 'bilanAt' | 'bilanCopied' | 'bilanEditedAt' | 'bilanMeasures' | 'bilanForm'>
export interface BackupData { patients: Patient[]; days: Day[]; orders: OrderTemplate[]; settings: Setting[]; doctors: Doctor[] }
// GRP, sexe, attente, pause, antécédents et détail de la prescription ne sont pas importés : un patient déjà connu garde ses réglages, un nouveau part sans.
// La fin d’ordonnance importée ne vaut que si la prescription du patient n’est pas datée (sinon la fin calculée l’emporte).
const NOT_IMPORTED = ['nsDates', 'group', 'sex', 'alert', 'alertReason', 'paused', 'pauseReason', 'atcdKine', 'atcdOther', 'prescriptionLabel', 'prescriptionDate', 'prescriptionDuration', 'prescriptionUnit'] as const
export type ImportedPatient = Pick<Identity, 'lastName' | 'firstName'> & Omit<PatientCare, typeof NOT_IMPORTED[number]>
type EditableField = 'lastName' | 'firstName' | 'room' | 'priority' | 'coverage' | 'days' | 'ifd' | 'pointed' | 'billed' | 'prescriptionEnd' | 'doctor' | 'rating' | 'group' | 'sex' | 'alert' | 'alertReason' | 'paused' | 'pauseReason' | 'prescriptionLabel' | 'prescriptionDate' | 'prescriptionDuration' | 'prescriptionUnit' | 'atcdKine' | 'atcdOther'
// Jours prévus retenus dans la journée (aujourd’hui et après) : une fiche modifiée plus tard ne change pas le passé.
function syncPlanned(entry: Entry, patient: Pick<Patient, 'days'>, date: string): boolean {
  const planned = plannedOn(patient.days ?? '', date)
  if (entry.planned === planned) return false
  entry.planned = planned
  return true
}
// Pause de la fiche recopiée dans une journée d’aujourd’hui ou à venir ; renvoie vrai si l’entrée a changé.
function syncPause(entry: Entry, patient: Pick<Patient, 'paused' | 'pauseReason'>): boolean {
  const pause = patient.paused ? patient.pauseReason : undefined
  if (entry.pause === pause) return false
  if (pause === undefined) delete entry.pause
  else entry.pause = pause
  return true
}
export class TourRepository {
  private database: TourDatabase
  private today: () => string
  constructor(database = db, today: () => string = localDate) { this.database = database; this.today = today }
  async initialize(): Promise<void> {
    await this.database.transaction('rw', this.database.settings, this.database.patients, async () => {
      if (await this.database.settings.get('initialized')) return
      const samples = [ ['Martin', 'Alice', '12'], ['Bernard', 'Louis', '18'], ['Petit', 'Jeanne', '24'], ['Robert', 'Paul', '31'] ]
      // Never seed a database that already contains user patients.
      if (await this.database.patients.count() === 0) await this.database.patients.bulkAdd(samples.map(([lastName, firstName, room]) => ({ ...careDefaults(), id: crypto.randomUUID(), lastName, firstName, room, priority: '', demo: true, archived: false, createdAt: localDate() })))
      await this.database.settings.put({ key: 'initialized', value: 'yes' })
    })
  }
  private async activePatients(): Promise<Patient[]> {
    return (await this.database.patients.toArray()).filter(p => !p.archived).sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr'))
  }
  // Journée non enregistrée : patients actifs rangés selon le modèle du même jour de semaine, sous les repères ;
  // la pause en cours n’y figure qu’aujourd’hui et après (une journée passée saisie après coup ne la reçoit pas).
  private async draftDay(date: string): Promise<Day> {
    const patients = await this.activePatients()
    const activeIds = new Set(patients.map(p => p.id))
    const template = await this.database.orders.get(parseDate(date).getDay())
    const order = template?.order.filter(id => SEPARATORS.includes(id) || activeIds.has(id)) ?? [...SEPARATORS]
    for (const separator of SEPARATORS) if (!order.includes(separator)) order.push(separator)
    for (const patient of patients) if (!order.includes(patient.id)) order.push(patient.id)
    return { date, entries: Object.fromEntries(patients.map(patient => [patient.id, { patient: identityOf(patient), session: null, note: '', planned: plannedOn(patient.days ?? '', date), ...(patient.paused && date >= this.today() ? { pause: patient.pauseReason } : {}) }])), order, mood: null, comment: '' }
  }
  // Journée à afficher : celle enregistrée, sinon un brouillon qui ne sera écrit qu’à la première saisie.
  async dayView(date: string): Promise<Day> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    return (await this.database.days.get(date)) ?? this.draftDay(date)
  }
  // Prépare aujourd’hui et les jours futurs ; une journée passée n’est modifiée que par une saisie explicite.
  async ensureDay(date: string): Promise<void> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    if (date < this.today()) return
    await this.database.transaction('rw', this.database.days, this.database.patients, this.database.orders, async () => {
      const existing = await this.database.days.get(date)
      if (!existing) { await this.database.days.put(await this.draftDay(date)); return }
      const patients = await this.activePatients()
      const day = existing
      let changed = false
      for (const separator of SEPARATORS) if (!day.order.includes(separator)) { day.order.push(separator); changed = true }
      for (const patient of patients) {
        const entry = day.entries[patient.id]
        if (!entry) { day.entries[patient.id] = { patient: identityOf(patient), session: null, note: '' }; changed = true }
        else if (JSON.stringify(entry.patient) !== JSON.stringify(identityOf(patient))) { entry.patient = identityOf(patient); changed = true }
        if (syncPause(day.entries[patient.id], patient)) changed = true
        if (syncPlanned(day.entries[patient.id], patient, date)) changed = true
        if (!day.order.includes(patient.id)) { day.order.push(patient.id); changed = true }
      }
      const activeIds = new Set(patients.map(p => p.id))
      const filtered = day.order.filter(id => SEPARATORS.includes(id) || (day.entries[id] && (activeIds.has(id) || hasTrace(day.entries[id]))))
      if (filtered.length !== day.order.length) { day.order = filtered; changed = true }
      if (changed) await this.database.days.put(day)
    })
  }
  // Une fiche modifiée met à jour l’identité et la pause retenues par aujourd’hui et les jours futurs ; le passé garde les siennes.
  private async refreshSnapshots(patients: Patient[]): Promise<void> {
    const byId = new Map(patients.map(patient => [patient.id, patient]))
    await this.database.days.where('date').aboveOrEqual(this.today()).modify(day => {
      for (const [id, entry] of Object.entries(day.entries)) { const patient = byId.get(id); if (patient) { entry.patient = identityOf(patient); syncPause(entry, patient); syncPlanned(entry, patient, day.date) } }
    })
  }
  private async changeDay(date: string, update: (day: Day) => void): Promise<void> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    await this.database.transaction('rw', this.database.days, this.database.patients, this.database.orders, async () => {
      const day = (await this.database.days.get(date)) ?? await this.draftDay(date)
      update(day)
      await this.database.days.put(day)
    })
  }
  private entry(day: Day, id: string) {
    const entry = day.entries[id]
    if (!entry) throw new Error('Ce patient ne figure pas dans cette journée.')
    return entry
  }
  async setSession(date: string, id: string, session: 'A' | 'B'): Promise<void> { await this.changeDay(date, day => { const entry = this.entry(day, id); entry.session = toggleSession(entry.session, session) }) }
  async setNote(date: string, id: string, note: string): Promise<void> { await this.changeDay(date, day => { this.entry(day, id).note = note }) }
  // Un bilan modifié n’est plus considéré comme copié ; vidé, il perd aussi son heure de début.
  // html : version mise en forme du même bilan ; absente, le bilan est du texte brut.
  async setBilan(date: string, id: string, bilan: string, html?: string, now = new Date().toISOString()): Promise<void> {
    await this.changeDay(date, day => {
      const entry = this.entry(day, id)
      if (entry.bilan === bilan && entry.bilanHtml === html) return
      entry.bilan = bilan
      if (html !== undefined && bilan.trim()) entry.bilanHtml = html
      else delete entry.bilanHtml
      delete entry.bilanCopied
      if (!bilan.trim()) { delete entry.bilanAt; delete entry.bilanEditedAt }
      else { entry.bilanAt ??= now; entry.bilanEditedAt = now }
    })
  }
  // Supprimer le bilan supprime aussi les mesures qui en avaient été tirées.
  async deleteBilan(date: string, id: string): Promise<void> {
    await this.setBilan(date, id, '')
    await this.setBilanMeasures(date, id, {})
    await this.setBilanForm(date, id, undefined)
  }
  // Repères cochés du bilan (catalogue de l’organisateur) : vides, ils disparaissent. Ils ne changent pas la marque « copié »
  // du texte : seule la copie du texte compte, et une case cochée se retrouve dans le texte par ✨ ou « Insérer les cochés ».
  async setBilanForm(date: string, id: string, form: BilanForm | undefined): Promise<void> {
    await this.changeDay(date, day => {
      const entry = this.entry(day, id)
      if (form && (hasFormContent(form) || form.preset)) entry.bilanForm = form
      else delete entry.bilanForm
    })
  }
  // Tests reconnus dans le bilan libre et validés : remplacent ceux déjà enregistrés pour ce jour.
  async setBilanMeasures(date: string, id: string, measures: FlexInput): Promise<void> {
    await this.changeDay(date, day => {
      const entry = this.entry(day, id)
      if (hasFlexContent(measures)) entry.bilanMeasures = { choices: measures.choices ?? [], values: measures.values ?? {} }
      else delete entry.bilanMeasures
    })
  }
  // Test standardisé du jour : modifier le décoche « copié » ; vidé (ni cotation ni texte), il disparaît.
  async setTest(date: string, id: string, type: TestType, patch: Partial<Pick<TestRecord, 'scores' | 'notes' | 'notesHtml' | 'resultHtml' | 'aiObservations' | 'aiChecks' | 'aiFilled' | 'aiSource' | 'choices' | 'values'>>, now = new Date().toISOString()): Promise<void> {
    await this.changeDay(date, day => {
      const entry = this.entry(day, id)
      const record: TestRecord = { scores: {}, notes: '', at: now, ...entry.tests?.[type], ...patch, editedAt: now }
      delete record.copied
      // Le texte retouché ne vaut que pour ce qu’il résume : cotation et dictée du Tinetti, formulaire du bilan marche / équilibre
      // (la dictée n’y entre qu’au travers du formulaire, quand l’IA l’intègre).
      const source = type === 'marcheEquilibre' ? [patch.choices, patch.values] : [patch.scores, patch.notes, patch.values]
      if (patch.resultHtml === undefined && source.some(value => value !== undefined)) delete record.resultHtml
      if (!record.resultHtml?.trim()) delete record.resultHtml
      if (!record.notes.trim()) delete record.notesHtml
      const tests = { ...entry.tests }
      if (hasTestContent(record)) tests[type] = record
      else delete tests[type]
      if (Object.keys(tests).length) entry.tests = tests
      else delete entry.tests
    })
  }
  async deleteTest(date: string, id: string, type: TestType): Promise<void> { await this.restoreTest(date, id, type, undefined) }
  async restoreTest(date: string, id: string, type: TestType, record: TestRecord | undefined): Promise<void> {
    await this.changeDay(date, day => {
      const entry = this.entry(day, id)
      const tests = { ...entry.tests }
      if (record) tests[type] = record
      else delete tests[type]
      if (Object.keys(tests).length) entry.tests = tests
      else delete entry.tests
    })
  }
  // Copier un test vaut évaluation faite le jour de la copie ; copier les tests rapides vaut transmission.
  async markTestCopied(date: string, id: string, type: TestType): Promise<void> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    await this.database.transaction('rw', this.database.days, this.database.patients, async () => {
      const day = await this.database.days.get(date)
      const record = day?.entries[id]?.tests?.[type]
      if (!day || !hasTestContent(record)) throw new Error('Ce test n’existe plus.')
      record!.copied = true
      await this.database.days.put(day)
      const patient = await this.database.patients.get(id)
      const today = this.today()
      const field = type === 'mesures' ? 'transDates' : 'evalDates'
      if (patient && !(patient[field] ?? []).includes(today)) await this.database.patients.put({ ...patient, [field]: [...(patient[field] ?? []), today].sort() })
    })
  }
  // Annulation : remet le bilan exactement comme à l’ouverture de la page.
  async restoreBilan(date: string, id: string, snapshot: BilanSnapshot): Promise<void> {
    await this.changeDay(date, day => {
      const entry = this.entry(day, id)
      for (const key of ['bilan', 'bilanHtml', 'bilanAt', 'bilanCopied', 'bilanEditedAt', 'bilanMeasures', 'bilanForm'] as const) {
        if (snapshot[key] === undefined) delete entry[key]
        else (entry as unknown as Record<string, unknown>)[key] = snapshot[key]
      }
    })
  }
  // Test NS recopié dans NetSoin (✓ du bouton NS) : coche « Éval » le jour de la recopie et note la date du test
  // (dernier test NS du résident) ; l’empreinte des valeurs recopiées permet de signaler une modification ultérieure.
  async validateNs(date: string, id: string, test: NsTest, fingerprint: string): Promise<void> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    await this.database.transaction('rw', this.database.days, this.database.patients, async () => {
      const day = await this.database.days.get(date)
      const entry = day?.entries[id]
      if (!day || !entry) throw new Error('Ce bilan n’existe plus.')
      entry.ns = { ...entry.ns, [test]: fingerprint }
      await this.database.days.put(day)
      const patient = await this.database.patients.get(id)
      if (!patient) return
      const today = this.today()
      const add = (list: string[] | undefined, value: string) => (list ?? []).includes(value) ? (list ?? []) : [...(list ?? []), value].sort()
      await this.database.patients.put({ ...patient, evalDates: add(patient.evalDates, today), nsDates: add(patient.nsDates, date) })
    })
  }
  // Copier un bilan vaut transmission faite le jour de la copie (cochée dans la fiche si le patient existe encore).
  async markBilanCopied(date: string, id: string): Promise<void> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    await this.database.transaction('rw', this.database.days, this.database.patients, async () => {
      const day = await this.database.days.get(date)
      const entry = day?.entries[id]
      if (!day || !entry?.bilan?.trim()) throw new Error('Ce bilan n’existe plus.')
      entry.bilanCopied = true
      await this.database.days.put(day)
      const patient = await this.database.patients.get(id)
      const today = this.today()
      if (patient && !(patient.transDates ?? []).includes(today)) await this.database.patients.put({ ...patient, transDates: [...(patient.transDates ?? []), today].sort() })
    })
  }
  async setMood(date: string, mood: Mood): Promise<void> { await this.changeDay(date, day => { day.mood = mood }) }
  async setComment(date: string, comment: string): Promise<void> { await this.changeDay(date, day => { day.comment = comment }) }
  async reorder(date: string, order: string[]): Promise<void> {
    if (!validDate(date)) throw new Error('Choisissez une date valide.')
    await this.database.transaction('rw', this.database.days, this.database.patients, this.database.orders, async () => {
      const day = (await this.database.days.get(date)) ?? await this.draftDay(date)
      if (order.length !== day.order.length || new Set(order).size !== order.length || order.some(id => !day.order.includes(id))) throw new Error('L’ordre de la journée a changé. Réessayez.')
      day.order = order
      await this.database.days.put(day)
      const weekday = parseDate(date).getDay()
      await this.database.orders.put({ weekday, order })
      // Les journées suivantes du même jour de semaine déjà ouvertes à l’avance suivent le nouvel ordre ; les journées passées gardent le leur.
      await this.database.days.where('date').above(date).and(later => later.date >= this.today()).modify(later => {
        if (parseDate(later.date).getDay() === weekday) later.order = applyOrder(order, later.order)
      })
    })
  }
  async addPatient(input: Pick<Identity, 'lastName' | 'firstName' | 'room' | 'priority'>): Promise<string> {
    if (!input.lastName.trim()) throw new Error('Le nom est obligatoire.')
    const id = crypto.randomUUID()
    await this.database.patients.add({ ...careDefaults(), ...input, lastName: input.lastName.trim(), firstName: input.firstName.trim(), id, demo: false, archived: false, createdAt: localDate() })
    return id
  }
  async updatePatient(id: string, patch: Partial<Pick<Patient, EditableField>>): Promise<void> {
    if (patch.lastName !== undefined && !patch.lastName.trim()) throw new Error('Le nom est obligatoire.')
    if (patch.prescriptionEnd && !validDate(patch.prescriptionEnd)) throw new Error('Date de fin d’ordonnance invalide.')
    if (patch.prescriptionDate && !validDate(patch.prescriptionDate)) throw new Error('Date de prescription invalide.')
    if (patch.prescriptionDuration != null && !(Number.isInteger(patch.prescriptionDuration) && patch.prescriptionDuration > 0)) throw new Error('Durée de prescription invalide.')
    if (patch.prescriptionUnit !== undefined && !DURATION_UNITS.includes(patch.prescriptionUnit)) throw new Error('Unité de durée invalide.')
    const normalized = Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])) as Partial<Patient>
    await this.database.transaction('rw', this.database.patients, this.database.days, async () => {
      if (await this.database.patients.update(id, normalized) === 0) throw new Error('Ce patient n’existe plus.')
      const patient = await this.database.patients.get(id)
      // Date de prescription connue : la fin se recalcule (durée absente = 1 an).
      if (patient && effectivePrescriptionEnd(patient) !== patient.prescriptionEnd) await this.database.patients.update(id, { prescriptionEnd: effectivePrescriptionEnd(patient) })
      if (patient) await this.refreshSnapshots([patient])
    })
    // Mettre en pause laisse une trace dans la journée du jour, même si elle n’avait pas encore été ouverte.
    if (patch.paused !== undefined || patch.pauseReason !== undefined) await this.ensureDay(this.today())
  }
  // Tableau des patients : décoche Pointé ou Facturé pour tous les patients actifs (ni archivés ni supprimés), en une transaction.
  // Rien d’autre n’est touché (séances, IFD, ordonnance, médecin).
  async resetPatientFlag(field: 'pointed' | 'billed'): Promise<number> {
    return this.database.transaction('rw', this.database.patients, () => this.database.patients.filter(patient => !patient.archived && patient[field]).modify(patient => { patient[field] = false }))
  }
  async toggleFollowUp(id: string, kind: 'evalDates' | 'transDates' | 'nsDates', date: string): Promise<void> {
    await this.database.transaction('rw', this.database.patients, async () => {
      const patient = await this.database.patients.get(id)
      if (!patient) throw new Error('Ce patient n’existe plus.')
      await this.database.patients.put({ ...patient, [kind]: toggleDate(patient[kind] ?? [], date) })
    })
  }
  // Remplace la liste des patients. Un patient importé déjà connu (même nom et prénom) garde son identifiant,
  // donc son historique, son ordre et ses dates d’éval/trans ; les autres sont supprimés, les journées passées gardent leurs snapshots.
  async replacePatients(imported: ImportedPatient[]): Promise<void> {
    if (!imported.length || imported.some(patient => !patient.lastName.trim())) throw new Error('Import vide ou nom manquant.')
    await this.database.transaction('rw', this.database.patients, this.database.days, this.database.settings, async () => {
      const known = new Map<string, Patient[]>()
      for (const patient of (await this.database.patients.toArray()).sort((a, b) => Number(a.archived) - Number(b.archived))) known.set(identityKey(patient), [...known.get(identityKey(patient)) ?? [], patient])
      const merge = (a: string[], b: string[]) => [...new Set([...a, ...b])].sort()
      const patients = imported.map(input => {
        const patient: Partial<Patient> & ImportedPatient = { ...input, lastName: input.lastName.trim(), firstName: input.firstName.trim() }
        for (const key of NOT_IMPORTED) delete patient[key]
        const match = known.get(identityKey(patient))?.shift()
        if (!match) return { ...careDefaults(), ...patient, id: crypto.randomUUID(), room: '', priority: '', demo: false, archived: false, createdAt: localDate() }
        const merged = { ...match, ...patient }
        return { ...merged, prescriptionEnd: effectivePrescriptionEnd(merged), evalDates: merge(match.evalDates ?? [], patient.evalDates), transDates: merge(match.transDates ?? [], patient.transDates), demo: false, archived: false }
      })
      await this.database.patients.clear()
      await this.database.patients.bulkAdd(patients)
      await this.refreshSnapshots(patients)
      await this.database.settings.put({ key: 'initialized', value: 'yes' })
    })
  }
  async archivePatient(id: string, archived: boolean): Promise<void> { if (await this.database.patients.update(id, { archived }) === 0) throw new Error('Ce patient n’existe plus.') }
  async deletePatient(id: string): Promise<void> { await this.database.patients.delete(id) }
  // Carnet des médecins : la fiche patient garde le nom du médecin (texte, aussi importé) ; renommer un médecin le renomme dans les fiches.
  async saveDoctor(input: Omit<Doctor, 'id'> & { id?: string }): Promise<string> {
    const doctor: Doctor = { id: input.id ?? crypto.randomUUID(), name: input.name.trim(), specialty: input.specialty.trim(), phone: input.phone.trim(), email: input.email.trim(), notes: input.notes.trim() }
    if (!doctor.name) throw new Error('Le nom du médecin est obligatoire.')
    await this.database.transaction('rw', this.database.doctors, this.database.patients, async () => {
      const others = (await this.database.doctors.toArray()).filter(item => item.id !== doctor.id)
      if (others.some(item => doctorKey(item.name) === doctorKey(doctor.name))) throw new Error('Ce médecin est déjà dans le carnet.')
      const before = input.id ? await this.database.doctors.get(input.id) : undefined
      await this.database.doctors.put(doctor)
      if (before && before.name !== doctor.name) await this.database.patients.filter(patient => doctorKey(patient.doctor) === doctorKey(before.name)).modify({ doctor: doctor.name })
    })
    return doctor.id
  }
  // Retirer un médecin du carnet laisse son nom dans les fiches.
  async deleteDoctor(id: string): Promise<void> { await this.database.doctors.delete(id) }
  async snapshot(): Promise<BackupData> {
    return this.database.transaction('r', [this.database.patients, this.database.days, this.database.orders, this.database.settings, this.database.doctors], async () => ({
      patients: await this.database.patients.toArray(), days: await this.database.days.toArray(),
      orders: await this.database.orders.toArray(), settings: (await this.database.settings.toArray()).filter(item => !PRIVATE_SETTINGS.includes(item.key)),
      doctors: await this.database.doctors.toArray(),
    }))
  }
  // Restauration complète : remplace patients, journées, ordres, réglages et carnet des médecins ; jamais de réinjection des fictifs ensuite.
  // Les réglages propres à l’appareil (clé OpenRouter) sont conservés et ceux du fichier ignorés.
  async restore(data: BackupData): Promise<void> {
    await this.database.transaction('rw', [this.database.patients, this.database.days, this.database.orders, this.database.settings, this.database.doctors], async () => {
      const kept = (await this.database.settings.toArray()).filter(item => PRIVATE_SETTINGS.includes(item.key))
      await Promise.all([this.database.patients.clear(), this.database.days.clear(), this.database.orders.clear(), this.database.settings.clear(), this.database.doctors.clear()])
      await this.database.doctors.bulkPut(data.doctors)
      await this.database.patients.bulkPut(data.patients)
      await this.database.days.bulkPut(data.days)
      await this.database.orders.bulkPut(data.orders)
      await this.database.settings.bulkPut([...data.settings.filter(item => item.key !== 'initialized' && !PRIVATE_SETTINGS.includes(item.key)), ...kept, { key: 'initialized', value: 'yes' }])
    })
  }
  async setSetting(key: string, value: string): Promise<void> { await this.database.settings.put({ key, value }) }
  async deleteSetting(key: string): Promise<void> { await this.database.settings.delete(key) }
  // Vue Pointage (pointage définitif seulement, jamais la séance A / B de la journée) : descendre un patient dans « non pointés »,
  // ou l’en remonter avec la couleur choisie (A bleu, B orange, rouge prévu non vu).
  async unpoint(date: string, id: string): Promise<void> {
    await this.changePointage(date, id, entry => { entry.unpointed = true; delete entry.pointage })
  }
  async repoint(date: string, id: string, kind: 'A' | 'B' | 'red'): Promise<void> {
    await this.changePointage(date, id, entry => { delete entry.unpointed; if (kind === entry.session) delete entry.pointage; else entry.pointage = kind })
  }
  private async changePointage(date: string, id: string, change: (entry: Entry) => void): Promise<void> {
    await this.database.transaction('rw', this.database.days, async () => {
      const day = await this.database.days.get(date)
      const entry = day?.entries[id]
      if (!day || !entry) throw new Error('Ce patient ne figure pas dans cette journée.')
      change(entry)
      await this.database.days.put(day)
    })
  }
  async markPointageExported(dates: string[], at: string): Promise<void> {
    await this.database.transaction('rw', this.database.days, async () => {
      await this.database.days.where('date').anyOf(dates).modify(day => { day.pointageExportedAt = at })
    })
  }
  // Case « Traité » de la vue Pointage : date du jour où on l’a cochée, retirée en la décochant.
  async setPointageDone(date: string, done: string | null): Promise<void> {
    await this.database.transaction('rw', this.database.days, async () => {
      const day = await this.database.days.get(date)
      if (!day) throw new Error('Cette journée n’existe pas.')
      if (done) day.pointageDone = done; else delete day.pointageDone
      await this.database.days.put(day)
    })
  }
  async daysBetween(start: string, end: string): Promise<Day[]> {
    if (!validDate(start) || !validDate(end) || start > end) throw new Error('La date de début doit précéder ou être égale à la date de fin.')
    return this.database.days.where('date').between(start, end, true, true).toArray()
  }
}
export const repository = new TourRepository()
