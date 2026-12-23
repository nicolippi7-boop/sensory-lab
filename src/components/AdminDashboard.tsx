import React, { useState } from 'react';
import { TestType } from '../types';
import type { SensoryTest, Product, Attribute, TestConfig, JudgeResult } from '../types';
import { useUserId } from '../contexts/SessionContext';
import { suggestAttributes, analyzeResults } from '../services/geminiService';
import { 
  Plus, BarChart2, Wand2, Loader2, ArrowLeft, StopCircle, Download, 
  Pencil, Trash2, Save, QrCode, X, Copy, Check, Wifi, Layers, Activity, 
  Target, Anchor, Shuffle, RefreshCw, ArrowUp, ArrowDown, Edit3, Users
} from 'lucide-react';
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, Tooltip, Legend } from 'recharts';
import * as XLSX from 'xlsx';
import { PanelistManager } from './PanelistManager';
import type { PanelistInput, PanelistProfile, PanelistProvisionResult } from '../services/isolatedDataService';

interface AdminDashboardProps {
  tests: SensoryTest[];
  results: JudgeResult[];
  onCreateTest: (test: SensoryTest) => Promise<void>;
  onUpdateTest: (test: SensoryTest) => Promise<void>;
  onDeleteTest: (testId: string) => Promise<void>;
  onNavigate: () => void;
  onLogout: () => Promise<void>;
  onCreateInvite: (testId: string) => Promise<string>;
  onAssignPanelist: (testId: string, username: string) => Promise<void>;
  onResetResults: (testId: string) => Promise<void>;
  onLoadPanelists: () => Promise<PanelistProfile[]>;
  onCreatePanelists: (panelists: PanelistInput[]) => Promise<PanelistProvisionResult[]>;
  onResetPanelistPassword: (username: string, password: string) => Promise<void>;
  onRevokePanelistAssignment: (assignmentId: string) => Promise<void>;
  onDeletePanelist: (username: string) => Promise<void>;
}

const generateId = () => Date.now().toString(36) + Math.random().toString(36).substr(2, 9);

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ 
  tests, results, onCreateTest, onUpdateTest, onDeleteTest, onNavigate, onLogout, onCreateInvite, onAssignPanelist, onResetResults,
  onLoadPanelists, onCreatePanelists, onResetPanelistPassword, onRevokePanelistAssignment, onDeletePanelist
}) => {
  const userId = useUserId();
  const [view, setView] = useState<'LIST' | 'CREATE' | 'DETAIL' | 'PANELISTS'>('LIST');
  const [selectedTest, setSelectedTest] = useState<SensoryTest | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [inviteTest, setInviteTest] = useState<SensoryTest | null>(null);
  const [inviteLink, setInviteLink] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);
  const [panelistUsername, setPanelistUsername] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [savingTest, setSavingTest] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [newTestName, setNewTestName] = useState('');
  const [newTestType, setNewTestType] = useState<TestType>(TestType.QDA);
  const [randomize, setRandomize] = useState(false);
  const [correctAnswerCode, setCorrectAnswerCode] = useState('');
  const [products, setProducts] = useState<Product[]>([
    { id: generateId(), name: 'Campione A', code: '101' }, 
    { id: generateId(), name: 'Campione B', code: '254' }
  ]);
  const [attributes, setAttributes] = useState<Attribute[]>([]);
  
  const [attrName, setAttrName] = useState('');
  const [attrDesc, setAttrDesc] = useState('');
  const [attrMin, setAttrMin] = useState('Debole');
  const [attrMax, setAttrMax] = useState('Forte');
  const [attrScale, setAttrScale] = useState<'linear' | 'likert5' | 'likert7' | 'likert9'>('linear');
  const [attrRefValue, setAttrRefValue] = useState<string>('');
  const [attrRefLabel, setAttrRefLabel] = useState<string>('');

  // STATI PER MODIFICA ATTRIBUTI
  const [editingAttrId, setEditingAttrId] = useState<string | null>(null);
  const [editAttrName, setEditAttrName] = useState('');
  const [editAttrDesc, setEditAttrDesc] = useState('');
  const [editAttrMin, setEditAttrMin] = useState('');
  const [editAttrMax, setEditAttrMax] = useState('');
  const [editAttrScale, setEditAttrScale] = useState<'linear' | 'likert5' | 'likert7' | 'likert9' | 'linear9'>('linear');
  const [editAttrRefValue, setEditAttrRefValue] = useState<string>('');
  const [editAttrRefLabel, setEditAttrRefLabel] = useState<string>('');

  const [aiLoading, setAiLoading] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [productDescForAi, setProductDescForAi] = useState('');

  const handleCopyLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error('Clipboard copy failed:', error);
      setInviteError('Impossibile copiare il link. Selezionalo e copialo manualmente.');
    }
  };

  const handleGenerateInvite = async () => {
    if (!inviteTest) return;
    setInviteLoading(true);
    setInviteError(null);
    try {
      setInviteLink(await onCreateInvite(inviteTest.id));
    } catch (error) {
      setInviteError(error instanceof Error ? error.message : 'Impossibile creare il link di invito.');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleAssignPanelist = async () => {
    if (!inviteTest || !panelistUsername.trim()) return;
    setInviteLoading(true);
    setInviteError(null);
    try {
      await onAssignPanelist(inviteTest.id, panelistUsername);
      setPanelistUsername('');
      setInviteError('Assegnazione completata.');
    } catch (error) {
      setInviteError(error instanceof Error ? error.message : 'Impossibile assegnare il test.');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleSave = async () => {
    if (!userId) {
      alert("Sessione non valida. Effettua di nuovo l'accesso.");
      return;
    }
    if (!newTestName.trim()) {
      alert("Inserisci un nome per il test.");
      return;
    }
    if (products.length === 0) {
      alert("Aggiungi almeno un prodotto.");
      return;
    }
    if (products.some(product => !product.id.trim() || !product.name.trim() || !product.code.trim())
      || new Set(products.map(product => product.code.trim().toLowerCase())).size !== products.length
      || new Set(products.map(product => product.id.trim())).size !== products.length) {
      alert('Ogni campione deve avere nome e codice univoci.');
      return;
    }
    if (newTestType === TestType.TRIANGLE || newTestType === TestType.PAIRED_COMPARISON) {
      if (!correctAnswerCode.trim() || !products.some(product => product.code.trim() === correctAnswerCode.trim())) {
        alert('Inserisci la risposta corretta usando il codice di un campione.');
        return;
      }
    }
    
    const normalizedProducts = products.map(product => ({
      ...product,
      name: product.name.trim(),
      code: product.code.trim()
    }));
    const testConfig: TestConfig = {
      instructions: getDefaultInstructions(newTestType),
      products: normalizedProducts,
      attributes,
      durationSeconds: (newTestType === TestType.TDS || newTestType === TestType.TIME_INTENSITY) ? 60 : undefined,
      randomizePresentation: randomize,
      correctOddSampleCode: (newTestType === TestType.TRIANGLE || newTestType === TestType.PAIRED_COMPARISON) ? correctAnswerCode.trim() : undefined
    };

    const testData: SensoryTest = {
      id: editingId || generateId(),
      userId,
      name: newTestName.trim(),
      type: newTestType,
      createdAt: editingId ? (tests.find(t => t.id === editingId)?.createdAt || new Date().toISOString()) : new Date().toISOString(),
      status: editingId ? tests.find(test => test.id === editingId)?.status || 'active' : 'active',
      config: testConfig
    };

    setSavingTest(true);
    try {
      if (editingId) {
        await onUpdateTest(testData);
        alert('Test aggiornato con successo!');
      } else {
        await onCreateTest(testData);
      }
      resetForm();
      setView('LIST');
    } catch (error) {
      alert(`Errore salvataggio test: ${error instanceof Error ? error.message : 'errore inatteso'}`);
    } finally {
      setSavingTest(false);
    }
  };

  const resetForm = () => {
    setEditingId(null); 
    setNewTestName(''); 
    setNewTestType(TestType.QDA); 
    setRandomize(false);
    setProducts([
      { id: generateId(), name: 'Campione A', code: '101' }, 
      { id: generateId(), name: 'Campione B', code: '254' }
    ]);
    setAttributes([]); 
    resetAttrInput(); 
    setCorrectAnswerCode(''); 
    setProductDescForAi('');
    setAiAnalysis(null);
  };

  const resetAttrInput = () => { 
    setAttrName(''); 
    setAttrDesc(''); 
    setAttrMin('Debole'); 
    setAttrMax('Forte'); 
    setAttrScale('linear'); 
    setAttrRefValue(''); 
    setAttrRefLabel(''); 
  };

  const handleEditAttribute = (attr: Attribute) => {
    setEditingAttrId(attr.id);
    setEditAttrName(attr.name);
    setEditAttrDesc(attr.description || '');
    setEditAttrMin(attr.leftAnchor || 'Debole');
    setEditAttrMax(attr.rightAnchor || 'Forte');
    setEditAttrScale(attr.scaleType);
    setEditAttrRefValue(attr.referenceValue?.toString() || '');
    setEditAttrRefLabel(attr.referenceLabel || '');
  };

  const handleSaveEditingAttribute = () => {
    if (!editAttrName.trim()) {
      alert('Inserisci un nome per l\'attributo.');
      return;
    }
    const updatedAttributes = attributes.map(attr => 
      attr.id === editingAttrId 
        ? {
            ...attr,
            name: editAttrName.trim(),
            description: editAttrDesc.trim(),
            leftAnchor: editAttrMin,
            rightAnchor: editAttrMax,
            scaleType: editAttrScale,
            referenceValue: editAttrRefValue !== '' ? Number(editAttrRefValue) : undefined,
            referenceLabel: editAttrRefLabel.trim() || undefined
          }
        : attr
    );
    setAttributes(updatedAttributes);
    setEditingAttrId(null);
  };

  const handleCancelEditingAttribute = () => {
    setEditingAttrId(null);
  };

  const handleMoveAttributeUp = (index: number) => {
    if (index === 0) return;
    const newAttributes = [...attributes];
    [newAttributes[index - 1], newAttributes[index]] = [newAttributes[index], newAttributes[index - 1]];
    setAttributes(newAttributes);
  };

  const handleMoveAttributeDown = (index: number) => {
    if (index === attributes.length - 1) return;
    const newAttributes = [...attributes];
    [newAttributes[index + 1], newAttributes[index]] = [newAttributes[index], newAttributes[index + 1]];
    setAttributes(newAttributes);
  };

  const handleAddAttribute = () => {
    if (!attrName.trim()) {
      alert("Inserisci un nome per l'attributo.");
      return;
    }
    
    const newAttribute: Attribute = {
      id: generateId(),
      name: attrName.trim(),
      description: attrDesc.trim(),
      leftAnchor: attrMin,
      rightAnchor: attrMax,
      scaleType: attrScale,
      referenceValue: attrRefValue !== '' ? Number(attrRefValue) : undefined,
      referenceLabel: attrRefLabel.trim() || undefined
    };
    
    setAttributes([...attributes, newAttribute]);
    resetAttrInput();
  };

  const handleAiSuggest = async () => {
    if (!productDescForAi.trim()) {
      alert("Inserisci una descrizione del prodotto per l'AI.");
      return;
    }
    
    setAiLoading(true);
    try {
      const suggestions = await suggestAttributes(productDescForAi);
      const newAttrs: Attribute[] = suggestions.map(name => ({
        id: generateId(),
        name,
        category: 'taste',
        scaleType: 'linear',
        leftAnchor: 'Debole',
        rightAnchor: 'Forte',
        description: ''
      } as Attribute));
      
      setAttributes([...attributes, ...newAttrs]);
    } catch (error) {
      console.error('Errore nella generazione AI:', error);
      alert("Errore nella generazione degli attributi tramite AI.");
    } finally {
      setAiLoading(false);
    }
  };

  const getDefaultInstructions = (type: TestType): string => {
    switch(type) {
      case TestType.TRIANGLE: return "Seleziona il campione diverso.";
      case TestType.QDA: return "Valuta l'intensità di ogni attributo.";
      case TestType.TDS: return "Seleziona l'attributo dominante nel tempo.";
      case TestType.NAPPING: return "Posiziona i campioni sulla mappa sensoriale.";
      case TestType.SORTING: return "Raggruppa i campioni simili assegnando lo stesso nome di gruppo.";
      case TestType.TIME_INTENSITY: return "Traccia l'intensità dell'attributo nel tempo.";
      case TestType.CATA: return "Seleziona tutti i descrittori applicabili.";
      case TestType.RATA: return "Seleziona i descrittori e valuta l'intensità.";
      case TestType.FLASH_PROFILE: return "Crea i tuoi attributi e valuta l'intensità per ogni campione.";
      default: return "Assaggia e valuta i campioni.";
    }
  };

  const handleResetResults = async (test: SensoryTest) => {
    const count = results.filter(r => r.testId === test.id).length;
    if (count === 0) {
      alert("Nessun risultato da cancellare per questo test.");
      return;
    }
    
    if(window.confirm(`⚠️ SEI SICURO? Vuoi cancellare tutte le ${count} risposte per "${test.name}"? Il test rimarrà configurato, ma perderai tutti i dati degli assaggiatori.`)) {
      try {
        await onResetResults(test.id);
        alert("✅ Risultati azzerati con successo.");
      } catch (err: any) {
        console.error('Errore cancellazione risultati:', err);
        alert("Errore durante la cancellazione: " + err.message);
      }
    }
  };

  const handleExportExcel = (test: SensoryTest) => {
    const testResults = results.filter(r => r.testId === test.id);
    if (testResults.length === 0) {
      alert("Nessun dato disponibile per l'esportazione.");
      return;
    }
    
    const data: any[] = [];
    testResults.forEach(res => {
      const commonHeaders = { 
        Giudice: res.judgeName, 
        Data_Invio: res.submittedAt, 
        Test: test.name, 
        Metodo: test.type 
      };
      
      // AGGIUNGI NOTE GENERALI ALLA RIGA DI TESTATA
      const commonHeadersWithNotes = {
        ...commonHeaders,
        Note_Generali: res.generalNotes || ''
      };
      
      if (test.type === TestType.TRIANGLE || test.type === TestType.PAIRED_COMPARISON) {
        const selection = test.type === TestType.TRIANGLE ? res.triangleSelection : res.pairedSelection;
        const baseRow = { 
          ...commonHeadersWithNotes, 
          Scelta_Giudice: selection || '-', 
          Risposta_Corretta: test.config.correctOddSampleCode || 'N/D', 
          Esito: (test.config.correctOddSampleCode && selection) ? 
            (test.config.correctOddSampleCode === selection ? 'CORRETTO' : 'ERRATO') : '-' 
        };
        
        if (test.type === TestType.TRIANGLE && res.triangleResponse) {
          data.push({
            ...baseRow,
            Tipo_Sentore: res.triangleResponse.sensoryCategoryType || '-',
            Descrizione_Differenza: res.triangleResponse.description || '-',
            Intensita: res.triangleResponse.intensity || 0,
            Risposta_Forzata: res.triangleResponse.isForcedResponse ? 'Si' : 'No'
          });
        } else {
          data.push(baseRow);
        }
      } else if (test.type === TestType.TDS) {
        const tdsStartTime = res.tdsStartTime ? new Date(res.tdsStartTime).toLocaleTimeString('it-IT') : '-';
        const tdsEndTime = res.tdsEndTime ? new Date(res.tdsEndTime).toLocaleTimeString('it-IT') : '-';
        
        const getAttributeName = (attrId: string) => {
          if (attrId === 'START') return 'START (Inizio Campione)';
          if (attrId === 'END') return 'END (Fine Campione)';
          return test.config.attributes.find(a => a.id === attrId)?.name || attrId;
        };
        
        Object.entries(res.tdsLogs || {}).forEach(([prodCode, logs]) => {
          const logEntries = logs as any[];
          logEntries.forEach((log: any, idx: number) => {
            data.push({
              ...commonHeadersWithNotes,
              Campione: prodCode,
              Tempo_Inizio_Test: tdsStartTime,
              Tempo_Fine_Test: tdsEndTime,
              Sequenza: idx + 1,
              Tempo_Registrazione: log.time ? `${log.time.toFixed(1)} s` : '-',
              Attributo_Dominante: getAttributeName(log.attributeId) || '-',
              Note_Campione: res.productNotes?.[prodCode] || ''
            });
          });
        });
      } else if (test.type === TestType.TIME_INTENSITY) {
        Object.entries(res.tiLogs || {}).forEach(([prodCode, logs]) => {
          const logEntries = logs as any[];
          
          if (logEntries.length === 0) return;
          
          // Trova l'attributo tracciato con dettagli completi
          let trackedAttributeId = 'Intensità';
          let trackedAttributeName = 'Intensità';
          
          if (logEntries.length > 0 && logEntries[0].attributeId) {
            trackedAttributeId = logEntries[0].attributeId;
            const attr = test.config.attributes.find(a => a.id === trackedAttributeId);
            trackedAttributeName = attr ? attr.name : trackedAttributeId;
          }
          
          // Esporta ogni punto di log con attributo specifico
          logEntries.forEach((log: any, idx: number) => {
            data.push({
              ...commonHeadersWithNotes,
              Campione: prodCode,
              Codice_Campione: prodCode,
              Attributo_Tracciato_ID: trackedAttributeId,
              Attributo_Tracciato_Nome: trackedAttributeName,
              Tempo_Secondi: log.time || 0,
              Tempo_Formattato: log.time ? `${log.time.toFixed(1)} s` : '0 s',
              Intensita: log.intensity || 0,
              Progresso_Tempo_Percentuale: `${((log.time || 0) / (test.config.durationSeconds || 60) * 100).toFixed(1)}%`,
              Sequenza_Punto: idx + 1,
              Note_Campione: res.productNotes?.[prodCode] || ''
            });
          });
          
          // Aggiungi una riga di riepilogo statistico
          if (logEntries.length > 0) {
            const intensities = logEntries.map((log: any) => log.intensity || 0);
            const avgIntensity = intensities.reduce((sum, val) => sum + val, 0) / intensities.length;
            const maxIntensity = Math.max(...intensities);
            const minIntensity = Math.min(...intensities);
            const maxTimeLog = logEntries.find((log: any) => log.intensity === maxIntensity);
            const maxTime = maxTimeLog ? maxTimeLog.time : 0;
            const duration = test.config.durationSeconds || 60;
            
            // Calcola area sotto la curva (approssimazione trapezoidale)
            let areaUnderCurve = 0;
            for (let i = 1; i < logEntries.length; i++) {
              const prevTime = logEntries[i-1].time || 0;
              const currTime = logEntries[i].time || 0;
              const prevIntensity = logEntries[i-1].intensity || 0;
              const currIntensity = logEntries[i].intensity || 0;
              const deltaTime = currTime - prevTime;
              const avgHeight = (prevIntensity + currIntensity) / 2;
              areaUnderCurve += avgHeight * deltaTime;
            }
            
            data.push({
              ...commonHeadersWithNotes,
              Campione: prodCode,
              Codice_Campione: prodCode,
              Attributo_Tracciato_Nome: trackedAttributeName,
              Tempo_Formattato: 'RIEPILOGO STATISTICO',
              Intensita_Media: avgIntensity.toFixed(2),
              Intensita_Max: maxIntensity,
              Tempo_Max_Intensita: `${maxTime.toFixed(1)} s`,
              Intensita_Min: minIntensity,
              Percentuale_Tempo_Max: `${(maxTime / duration * 100).toFixed(1)}%`,
              Area_Sotto_Curva: areaUnderCurve.toFixed(2),
              Durata_Totale: `${duration} s`,
              Punti_Rilevati: logEntries.length,
              Frequenza_Campionamento: `${(logEntries.length / duration).toFixed(2)} Hz`,
              Note_Campione: res.productNotes?.[prodCode] || ''
            });
          }
        });
      } else if (test.type === TestType.FLASH_PROFILE) {
        // Per Flash Profile, raccogliamo tutti gli attributi unici da tutti i giudici
        const allFlashAttributes = new Set<string>();
        
        // Prima passata: raccogli tutti gli attributi flash usati
        testResults.forEach(r => {
          // Aggiungi gli attributi dalla proprietà flashAttributes
          if (r.flashAttributes && Array.isArray(r.flashAttributes)) {
            r.flashAttributes.forEach(attr => allFlashAttributes.add(attr));
          }
          
          // Cerca anche negli qdaRatings con prefisso flash_
          Object.keys(r.qdaRatings || {}).forEach(key => {
            if (key.startsWith('flash_')) {
              const parts = key.split('_');
              if (parts.length >= 3) {
                const attrName = parts.slice(2).join('_');
                allFlashAttributes.add(attrName);
              }
            }
          });
        });
        
        // Per il giudice corrente, esporta i suoi dati
        const judgeFlashAttributes = new Set<string>();
        
        // Aggiungi gli attributi del giudice corrente
        if (res.flashAttributes && Array.isArray(res.flashAttributes)) {
          res.flashAttributes.forEach(attr => judgeFlashAttributes.add(attr));
        }
        
        Object.keys(res.qdaRatings || {}).forEach(key => {
          if (key.startsWith('flash_')) {
            const parts = key.split('_');
            if (parts.length >= 3) {
              const attrName = parts.slice(2).join('_');
              judgeFlashAttributes.add(attrName);
            }
          }
        });
        
        // Per ogni prodotto, crea una riga con tutti gli attributi
        test.config.products.forEach(prod => {
          const row: any = { 
            ...commonHeadersWithNotes, 
            Prodotto: prod.name, 
            Codice: prod.code 
          };
          
          // Aggiungi gli attributi flash del giudice
          Array.from(judgeFlashAttributes).forEach(attr => {
            const key = `flash_${prod.code}_${attr}`;
            row[`FP_${attr}`] = res.qdaRatings?.[key] || 0;
          });
          
          // Aggiungi anche gli attributi standard QDA se presenti
          test.config.attributes.forEach(stdAttr => {
            const stdKey = `${prod.code}_${stdAttr.id}`;
            row[`STD_${stdAttr.name}`] = res.qdaRatings?.[stdKey] || 0;
          });
          
          // Aggiungi note specifiche del prodotto
          row['Note_Campione'] = res.productNotes?.[prod.code] || '';
          
          data.push(row);
        });
        
        // Aggiungi anche una riga con la lista degli attributi personalizzati del giudice
        if (res.flashAttributes && res.flashAttributes.length > 0) {
          data.push({
            ...commonHeadersWithNotes,
            Prodotto: 'ATTRIBUTI_PERSONALIZZATI',
            Codice: 'LISTA',
            Attributi_Personali: res.flashAttributes.join(', ')
          });
        }
      } else if (test.type === TestType.NAPPING) {
        Object.entries(res.nappingData || {}).forEach(([code, coords]) => { 
          const c = coords as { x: number; y: number }; 
          data.push({ 
            ...commonHeadersWithNotes, 
            Codice_Campione: code, 
            Coordinata_X: c.x.toFixed(2), 
            Coordinata_Y: c.y.toFixed(2),
            Note_Campione: res.productNotes?.[code] || ''
          }); 
        });
      } else if (test.type === TestType.SORTING) {
        Object.entries(res.sortingGroups || {}).forEach(([code, group]) => { 
          data.push({ 
            ...commonHeadersWithNotes, 
            Codice_Campione: code, 
            Gruppo_Assegnato: group as string,
            Note_Campione: res.productNotes?.[code] || ''
          }); 
        });
      } else if (test.type === TestType.CATA) {
        test.config.products.forEach(prod => {
          const row: any = { 
            ...commonHeadersWithNotes, 
            Prodotto: prod.name, 
            Codice: prod.code,
            Note_Campione: res.productNotes?.[prod.code] || ''
          };
          test.config.attributes.forEach(attr => {
            const key = `${prod.code}_${attr.id}`;
            row[attr.name] = res.cataSelection?.includes(key) ? 1 : 0;
          });
          data.push(row);
        });
      } else if (test.type === TestType.RATA) {
        test.config.products.forEach(prod => {
          const row: any = { 
            ...commonHeadersWithNotes, 
            Prodotto: prod.name, 
            Codice: prod.code,
            Note_Campione: res.productNotes?.[prod.code] || ''
          };
          test.config.attributes.forEach(attr => {
            const key = `${prod.code}_${attr.id}`;
            row[attr.name] = res.rataSelection?.[key] || 0;
          });
          data.push(row);
        });
      } else if (test.type === TestType.QDA || test.type === TestType.HEDONIC) {
        test.config.products.forEach(prod => {
          const row: any = { 
            ...commonHeadersWithNotes, 
            Prodotto: prod.name, 
            Codice: prod.code,
            Note_Campione: res.productNotes?.[prod.code] || ''
          };
          test.config.attributes.forEach(attr => {
            const key = `${prod.code}_${attr.id}`;
            row[attr.name] = res.qdaRatings?.[key] || 0;
          });
          data.push(row);
        });
      }
      
      // Aggiungi una riga separata per le note generali se sono presenti
      if (res.generalNotes && res.generalNotes.trim() !== '') {
        data.push({
          Giudice: res.judgeName,
          Data_Invio: res.submittedAt,
          Test: test.name,
          Metodo: 'NOTE GENERALI',
          Prodotto: 'NOTE',
          Codice: 'GENERALI',
          Note_Generali: res.generalNotes
        });
      }
    });
    
    // Aggiungi righe di riepilogo per Flash Profile
    if (test.type === TestType.FLASH_PROFILE) {
      const allFlashAttributes = new Set<string>();
      
      testResults.forEach(res => {
        if (res.flashAttributes && Array.isArray(res.flashAttributes)) {
          res.flashAttributes.forEach(attr => allFlashAttributes.add(attr));
        }
        
        Object.keys(res.qdaRatings || {}).forEach(key => {
          if (key.startsWith('flash_')) {
            const parts = key.split('_');
            if (parts.length >= 3) {
              const attrName = parts.slice(2).join('_');
              allFlashAttributes.add(attrName);
            }
          }
        });
      });
      
      if (allFlashAttributes.size > 0) {
        data.push({
          Giudice: 'RIEPILOGO',
          Data_Invio: '',
          Test: test.name,
          Metodo: test.type,
          Prodotto: 'TUTTI_GLI_ATTRIBUTI',
          Codice: 'TOTALE',
          Totale_Attributi_Unici: allFlashAttributes.size,
          Elenco_Attributi: Array.from(allFlashAttributes).join(', ')
        });
      }
    }
    
    try {
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Dati Sensoriali");
      XLSX.writeFile(wb, `SensoryLab_${test.name.replace(/\s+/g, '_')}_Report.xlsx`);
    } catch (error) {
      console.error('Errore nell\'esportazione Excel:', error);
      alert('Errore durante l\'esportazione dei dati.');
    }
  };

  const getChartData = (test: SensoryTest) => {
    const testResults = results.filter(r => r.testId === test.id);
    if (testResults.length === 0) return [];
    
    return test.config.attributes.map(attr => {
      const item: any = { attribute: attr.name };
      
      test.config.products.forEach(prod => {
        let sum = 0;
        let count = 0;
        
        testResults.forEach(res => {
          const val = res.qdaRatings?.[`${prod.code}_${attr.id}`] || 0;
          if (val > 0) { 
            sum += val; 
            count++; 
          }
        });
        
        item[prod.name] = count > 0 ? parseFloat((sum / count).toFixed(2)) : 0;
      });
      
      // Aggiungi riferimento solo se esiste
      if (attr.referenceValue !== undefined) {
        item['Riferimento'] = attr.referenceValue;
      }
      
      return item;
    });
  };

  const handleAnalyze = async (test: SensoryTest) => {
    const testResults = results.filter(r => r.testId === test.id);
    if (testResults.length === 0) {
      alert("Nessun risultato disponibile per l'analisi.");
      return;
    }
    
    setAnalysisLoading(true);
    try {
      const summary = `Analisi test "${test.name}" (${test.type}). Risposte totali: ${testResults.length}.`;
      const analysis = await analyzeResults(test.name, test.type, summary);
      setAiAnalysis(analysis);
    } catch (error) {
      console.error('Errore nell\'analisi AI:', error);
      alert("Errore nella generazione dell'analisi AI.");
    } finally {
      setAnalysisLoading(false);
    }
  };

  const getMaxScale = (test: SensoryTest) => {
    let max = 0;
    test.config.attributes.forEach(attr => {
      let s = 100;
      switch (attr.scaleType) {
        case 'linear': s = 100; break;
        case 'linear9': s = 9; break;
        case 'linear10': s = 10; break;
        case 'likert5': s = 5; break;
        case 'likert7': s = 7; break;
        case 'likert9': s = 9; break;
        default: s = 100;
      }
      if (s > max) max = s;
    });
    return max || 100;
  };

  const getProductColor = (index: number): string => {
    const colors = [
      '#4f46e5', // Indigo vivido
      '#10b981', // Verde smeraldo
      '#f59e0b', // Ambra
      '#ec4899', // Rosa vivido
      '#8b5cf6', // Viola
      '#06b6d4', // Ciano
      '#d97706', // Arancio scuro
      '#7c3aed', // Viola profondo
      '#0891b2', // Blu-verde
      '#c2410c', // Arancio scuro
      '#be123c', // Rosso
      '#059669', // Verde scuro
    ];
    return colors[index % colors.length];
  };

  const handleDuplicateTest = (test: SensoryTest) => {
    const newTest: SensoryTest = {
      ...JSON.parse(JSON.stringify(test)),
      id: generateId(),
      userId: test.userId,
      name: `${test.name} (copy)`,
      createdAt: new Date().toISOString(),
      status: test.status || 'active'
    };
    
    void onCreateTest(newTest)
      .then(() => alert('Test duplicato con successo!'))
      .catch(error => alert(`Errore duplicazione: ${error instanceof Error ? error.message : 'errore inatteso'}`));
  };

  const handleEditClick = (test: SensoryTest) => {
    setEditingId(test.id); 
    setNewTestName(test.name); 
    setNewTestType(test.type);
    setProducts(test.config.products); 
    setAttributes(test.config.attributes);
    setRandomize(test.config.randomizePresentation || false); 
    setCorrectAnswerCode(test.config.correctOddSampleCode || '');
    setProductDescForAi('');
    setAiAnalysis(null);
    setView('CREATE');
  };

  return (
    <div className="max-w-6xl mx-auto">
      {showInviteModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setShowInviteModal(false)}>
            <div className="bg-white rounded-3xl p-10 max-w-md w-full shadow-2xl relative" onClick={e => e.stopPropagation()}>
                <button onClick={() => setShowInviteModal(false)} className="absolute top-4 right-4 text-slate-400"> <X size={24} /> </button>
                <div className="text-center">
                    <div className="w-20 h-20 bg-indigo-100 rounded-3xl flex items-center justify-center text-indigo-600 mx-auto mb-6"> <QrCode size={48} /> </div>
                    <h3 className="text-2xl font-black mb-2">Invita Panelisti</h3>
                    <p className="text-sm text-slate-500 mb-6">{inviteTest?.name}</p>
                    <div className="flex gap-2 mb-4">
                      <input
                        type="text"
                        value={panelistUsername}
                        onChange={event => setPanelistUsername(event.target.value)}
                        placeholder="Username del panelista"
                        autoCapitalize="none"
                        className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-3 text-sm"
                      />
                      <button
                        onClick={() => void handleAssignPanelist()}
                        disabled={!panelistUsername.trim() || inviteLoading}
                        className="rounded-xl bg-slate-800 px-4 py-3 text-sm font-bold text-white disabled:opacity-40"
                      >
                        Assegna
                      </button>
                    </div>
                    <div className="mb-4 text-xs text-slate-400">Oppure crea un link condivisibile, valido per un massimo di 500 riscatti.</div>
                    <button
                      onClick={() => void handleGenerateInvite()}
                      disabled={inviteLoading}
                      className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white disabled:opacity-40"
                    >
                      {inviteLoading ? 'Creazione...' : inviteLink ? 'Crea nuovo link' : 'Crea link di invito'}
                    </button>
                    {inviteLink && (
                      <div className="flex items-center gap-2 p-4 bg-slate-50 rounded-2xl border border-slate-200 mt-4">
                        <p className="text-xs break-all flex-1 text-left font-mono font-bold text-slate-500">{inviteLink}</p>
                        <button onClick={() => void handleCopyLink()} className="text-indigo-600 p-2 hover:bg-indigo-50 rounded-xl transition-colors" aria-label="Copia link">
                          {copied ? <Check size={20} /> : <Copy size={20} />}
                        </button>
                      </div>
                    )}
                    {inviteError && (
                      <p role="status" className={`mt-4 text-sm ${inviteError === 'Assegnazione completata.' ? 'text-green-700' : 'text-red-700'}`}>{inviteError}</p>
                    )}
                </div>
            </div>
        </div>
      )}

      {view === 'PANELISTS' ? (
        <PanelistManager
          tests={tests}
          onBack={() => setView('LIST')}
          onLoadPanelists={onLoadPanelists}
          onCreatePanelists={onCreatePanelists}
          onResetPassword={onResetPanelistPassword}
          onAssignToTest={onAssignPanelist}
          onRevokeAssignment={onRevokePanelistAssignment}
          onDeletePanelist={onDeletePanelist}
        />
      ) : view === 'CREATE' ? (
        <div className="max-w-4xl mx-auto">
          <button onClick={() => setView('LIST')} className="flex items-center gap-2 text-slate-500 mb-8 hover:text-indigo-600 font-bold transition-colors"> <ArrowLeft size={20} /> Dashboard </button>
          <h2 className="text-4xl font-black text-slate-900 mb-10 tracking-tighter">{editingId ? 'Modifica Sessione' : 'Nuovo Test'}</h2>
          
          <div className="space-y-10 bg-white p-10 rounded-[40px] shadow-sm border border-slate-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div>
                      <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2 ml-1">Nome del Test</label>
                      <input className="w-full p-4 border-2 border-slate-100 rounded-2xl outline-none focus:border-indigo-500 font-bold transition-all" value={newTestName} onChange={e => setNewTestName(e.target.value)} placeholder="es. Profilo Cioccolato" />
                  </div>
                  <div>
                      <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2 ml-1">Metodologia</label>
                      <select className="w-full p-4 border-2 border-slate-100 rounded-2xl outline-none focus:border-indigo-500 font-bold bg-white transition-all" value={newTestType} onChange={e => setNewTestType(e.target.value as TestType)}>
                          <optgroup label="Descrittivi & Dinamici">
                              <option value={TestType.QDA}>Profilo Descrittivo (QDA)</option>
                              <option value={TestType.TDS}>TDS (Dominanza)</option>
                              <option value={TestType.TIME_INTENSITY}>Time Intensity</option>
                              <option value={TestType.FLASH_PROFILE}>Flash Profile</option>
                          </optgroup>
                          <optgroup label="Discriminanti">
                              <option value={TestType.TRIANGLE}>Test Triangolare</option>
                              <option value={TestType.PAIRED_COMPARISON}>Confronto a Coppie</option>
                          </optgroup>
                          <optgroup label="Raggruppamento">
                              <option value={TestType.NAPPING}>Napping (Mappa)</option>
                              <option value={TestType.SORTING}>Sorting (Raggruppamento)</option>
                              <option value={TestType.CATA}>CATA (Check-all)</option>
                              <option value={TestType.RATA}>RATA (Seleziona & Vota)</option>
                          </optgroup>
                      </select>
                  </div>
              </div>

              <div className="flex items-center justify-between p-6 bg-indigo-50/50 rounded-3xl border-2 border-indigo-100/50">
                  <div className="flex items-center gap-4">
                      <div className="p-3 bg-indigo-100 rounded-2xl text-indigo-600">
                          <Shuffle size={20} />
                      </div>
                      <div>
                          <h4 className="font-black text-indigo-900 text-sm">Randomizzazione Campioni</h4>
                          <p className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider">L'ordine dei campioni sarà diverso per ogni assaggiatore.</p>
                      </div>
                  </div>
                  <button 
                      type="button"
                      onClick={() => setRandomize(!randomize)}
                      className={`w-16 h-9 rounded-full transition-all relative shadow-inner ${randomize ? 'bg-indigo-600' : 'bg-slate-200'}`}
                  >
                      <div className={`absolute top-1.5 w-6 h-6 bg-white rounded-full shadow-md transition-all ${randomize ? 'left-8' : 'left-1.5'}`} />
                  </button>
              </div>

              {(newTestType === TestType.TRIANGLE || newTestType === TestType.PAIRED_COMPARISON) && (
                <div className="bg-amber-50 p-6 rounded-3xl border border-amber-100">
                  <label className="block text-xs font-black text-amber-600 uppercase tracking-widest mb-2 ml-1">Risposta Corretta (Codice Campione)</label>
                  <input className="w-full p-4 border-2 border-white rounded-2xl outline-none focus:border-amber-500 font-black font-mono transition-all" value={correctAnswerCode} onChange={e => setCorrectAnswerCode(e.target.value)} placeholder="Inserisci il codice del campione da indovinare..." />
                </div>
              )}

              <div>
                  <h3 className="text-xl font-black text-slate-800 mb-6 flex items-center gap-3"> <Layers className="text-indigo-500" /> Campioni</h3>
                  <div className="space-y-4">
                      {products.map((p, idx) => (
                          <div key={p.id} className="flex gap-4 items-center">
                              <input className="flex-1 p-4 border-2 border-slate-100 rounded-2xl font-bold transition-all focus:border-indigo-500" value={p.name} onChange={(e) => { const n = [...products]; n[idx].name = e.target.value; setProducts(n); }} placeholder="Nome Prodotto" />
                              <input className="w-28 p-4 border-2 border-slate-100 rounded-2xl text-center font-black font-mono transition-all focus:border-indigo-500" value={p.code} onChange={(e) => { const n = [...products]; n[idx].code = e.target.value; setProducts(n); }} placeholder="Cod" />
                              <button onClick={() => setProducts(products.filter((_, i) => i !== idx))} className="text-slate-300 hover:text-red-500 p-3 transition-colors"> <Trash2 size={24} /> </button>
                          </div>
                      ))}
                      <button onClick={() => setProducts([...products, { id: generateId(), name: '', code: '' }])} className="text-indigo-600 font-black text-sm flex items-center gap-2 px-4 py-2 hover:bg-indigo-50 rounded-xl transition-all"> <Plus size={18} /> Aggiungi Prodotto </button>
                  </div>
              </div>

              <div>
                  <div className="flex justify-between items-center mb-6">
                      <h3 className="text-xl font-black text-slate-800 flex items-center gap-3"> <Activity className="text-indigo-500" /> Attributi</h3>
                      <div className="flex gap-2">
                           <input className="p-3 text-sm border-2 border-slate-100 rounded-xl w-56 font-medium focus:border-indigo-300 outline-none" placeholder="Descrizione AI..." value={productDescForAi} onChange={e => setProductDescForAi(e.target.value)} />
                           <button onClick={handleAiSuggest} disabled={aiLoading || !productDescForAi} className="px-5 py-3 bg-purple-100 text-purple-700 rounded-xl text-sm font-black flex items-center gap-2 hover:bg-purple-200 transition-all"> {aiLoading ? <Loader2 size={18} className="animate-spin" /> : <Wand2 size={18} />} AI </button>
                      </div>
                  </div>
                  <div className="bg-slate-50 p-8 rounded-[32px] border-2 border-slate-100 mb-8">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-6">
                          <div className="col-span-2">
                              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1">Nome Attributo</label>
                              <input className="w-full p-4 border-2 border-white rounded-2xl font-bold focus:border-indigo-500 transition-all" placeholder="es. Dolcezza" value={attrName} onChange={e => setAttrName(e.target.value)} />
                          </div>
                          <div className="col-span-1">
                              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1">Ancora Min</label>
                              <input className="w-full p-4 border-2 border-white rounded-2xl font-bold text-xs focus:border-indigo-500 transition-all" placeholder="Min" value={attrMin} onChange={e => setAttrMin(e.target.value)} />
                          </div>
                          <div className="col-span-1">
                              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1">Ancora Max</label>
                              <input className="w-full p-4 border-2 border-white rounded-2xl font-bold text-xs focus:border-indigo-500 transition-all" placeholder="Max" value={attrMax} onChange={e => setAttrMax(e.target.value)} />
                          </div>
                          <div className="col-span-2">
                              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1">Riferimento (Opzionale)</label>
                              <div className="flex gap-2">
                                  <input className="flex-1 p-4 border-2 border-white rounded-2xl font-bold text-sm focus:border-indigo-500 transition-all" placeholder="Etichetta" value={attrRefLabel} onChange={e => setAttrRefLabel(e.target.value)} />
                                  <input type="number" className="w-24 p-4 border-2 border-white rounded-2xl font-bold text-sm focus:border-indigo-500 transition-all" placeholder="Val." value={attrRefValue} onChange={e => setAttrRefValue(e.target.value)} />
                              </div>
                          </div>
                          {(newTestType === TestType.QDA || newTestType === TestType.FLASH_PROFILE || newTestType === TestType.RATA || newTestType === TestType.TIME_INTENSITY) && (
                          <div className="col-span-2">
                              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1">Tipo Scala</label>
                              <select className="w-full p-4 border-2 border-white rounded-2xl bg-white font-bold outline-none focus:border-indigo-500 transition-all" value={attrScale} onChange={e => setAttrScale(e.target.value as any)}>
                                  <option value="linear">Lineare (1-100)</option>
                                  <option value="linear9">Lineare 1-9 (step 0.1)</option>
                                  <option value="likert5">Likert 5 pt</option>
                                  <option value="likert7">Likert 7 pt</option>
                                  <option value="likert9">9 pt (Edonica)</option>
                              </select>
                          </div>
                          )}
                      </div>
                      <button onClick={handleAddAttribute} disabled={!attrName.trim()} className="w-full py-4 bg-slate-800 text-white rounded-2xl font-black hover:bg-slate-900 transition-all shadow-xl disabled:opacity-30"> AGGIUNGI ATTRIBUTO </button>
                  </div>
                  {/* FORM PER EDITING ATTRIBUTO */}
                  {editingAttrId && (
                      <div className="bg-amber-50 p-8 rounded-[32px] border-2 border-amber-100 mb-8">
                          <h4 className="text-lg font-black text-amber-900 mb-6 flex items-center gap-2"><Edit3 size={20} /> Modifica Attributo</h4>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-6">
                              <div className="col-span-2">
                                  <label className="block text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1.5 ml-1">Nome Attributo</label>
                                  <input className="w-full p-4 border-2 border-white rounded-2xl font-bold focus:border-amber-500 transition-all" placeholder="es. Dolcezza" value={editAttrName} onChange={e => setEditAttrName(e.target.value)} />
                              </div>
                              <div className="col-span-1">
                                  <label className="block text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1.5 ml-1">Ancora Min</label>
                                  <input className="w-full p-4 border-2 border-white rounded-2xl font-bold text-xs focus:border-amber-500 transition-all" placeholder="Min" value={editAttrMin} onChange={e => setEditAttrMin(e.target.value)} />
                              </div>
                              <div className="col-span-1">
                                  <label className="block text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1.5 ml-1">Ancora Max</label>
                                  <input className="w-full p-4 border-2 border-white rounded-2xl font-bold text-xs focus:border-amber-500 transition-all" placeholder="Max" value={editAttrMax} onChange={e => setEditAttrMax(e.target.value)} />
                              </div>
                              <div className="col-span-2">
                                  <label className="block text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1.5 ml-1">Descrizione</label>
                                  <input className="w-full p-4 border-2 border-white rounded-2xl font-bold focus:border-amber-500 transition-all" placeholder="Descrizione (opzionale)" value={editAttrDesc} onChange={e => setEditAttrDesc(e.target.value)} />
                              </div>
                              <div className="col-span-2">
                                  <label className="block text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1.5 ml-1">Riferimento (Opzionale)</label>
                                  <div className="flex gap-2">
                                      <input className="flex-1 p-4 border-2 border-white rounded-2xl font-bold text-sm focus:border-amber-500 transition-all" placeholder="Etichetta" value={editAttrRefLabel} onChange={e => setEditAttrRefLabel(e.target.value)} />
                                      <input type="number" className="w-24 p-4 border-2 border-white rounded-2xl font-bold text-sm focus:border-amber-500 transition-all" placeholder="Val." value={editAttrRefValue} onChange={e => setEditAttrRefValue(e.target.value)} />
                                  </div>
                              </div>
                              {(newTestType === TestType.QDA || newTestType === TestType.FLASH_PROFILE || newTestType === TestType.RATA || newTestType === TestType.TIME_INTENSITY) && (
                              <div className="col-span-2">
                                  <label className="block text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1.5 ml-1">Tipo Scala</label>
                                  <select className="w-full p-4 border-2 border-white rounded-2xl bg-white font-bold outline-none focus:border-amber-500 transition-all" value={editAttrScale} onChange={e => setEditAttrScale(e.target.value as any)}>
                                      <option value="linear">Lineare (1-100)</option>
                                      <option value="linear9">Lineare 1-9 (step 0.1)</option>
                                      <option value="likert5">Likert 5 pt</option>
                                      <option value="likert7">Likert 7 pt</option>
                                      <option value="likert9">9 pt (Edonica)</option>
                                  </select>
                              </div>
                              )}
                          </div>
                          <div className="flex gap-3 justify-end">
                              <button onClick={handleCancelEditingAttribute} className="px-6 py-3 bg-slate-200 text-slate-700 rounded-2xl font-black hover:bg-slate-300 transition-all"> ANNULLA </button>
                              <button onClick={handleSaveEditingAttribute} disabled={!editAttrName.trim()} className="px-6 py-3 bg-amber-600 text-white rounded-2xl font-black hover:bg-amber-700 transition-all disabled:opacity-30"> SALVA MODIFICA </button>
                          </div>
                      </div>
                  )}

                  {/* LISTA ATTRIBUTI */}
                  <div className="space-y-2">
                      {attributes.map((attr, idx) => (
                          <div key={attr.id} className={`p-4 rounded-2xl border-2 transition-all ${editingAttrId === attr.id ? 'bg-amber-50 border-amber-200' : 'bg-white border-slate-100 hover:border-indigo-200'}`}>
                              <div className="flex items-center justify-between gap-3">
                                  <div className="flex-1">
                                      <div className="font-black text-slate-800 text-sm">{attr.name}</div>
                                      {attr.description && <div className="text-xs text-slate-500 mt-1">{attr.description}</div>}
                                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">{attr.scaleType} • {attr.leftAnchor} ↔ {attr.rightAnchor}</div>
                                  </div>
                                  
                                  <div className="flex items-center gap-2">
                                      <button 
                                          onClick={() => handleMoveAttributeUp(idx)} 
                                          disabled={idx === 0}
                                          className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors disabled:opacity-30 disabled:cursor-not-allowed" 
                                          title="Sposta su"
                                      > 
                                          <ArrowUp size={18} /> 
                                      </button>
                                      <button 
                                          onClick={() => handleMoveAttributeDown(idx)} 
                                          disabled={idx === attributes.length - 1}
                                          className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors disabled:opacity-30 disabled:cursor-not-allowed" 
                                          title="Sposta giù"
                                      > 
                                          <ArrowDown size={18} /> 
                                      </button>
                                      <button 
                                          onClick={() => handleEditAttribute(attr)} 
                                          className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-colors" 
                                          title="Modifica"
                                      > 
                                          <Edit3 size={18} /> 
                                      </button>
                                      <button 
                                          onClick={() => setAttributes(attributes.filter((_, i) => i !== idx))} 
                                          className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-xl transition-colors" 
                                          title="Elimina"
                                      > 
                                          <X size={18} /> 
                                      </button>
                                  </div>
                              </div>
                          </div>
                      ))}
                  </div>
              </div>

              <div className="pt-10 border-t-2 border-slate-50 flex justify-end">
                  <button onClick={() => void handleSave()} disabled={savingTest} className="px-12 py-5 bg-indigo-600 text-white font-black rounded-3xl shadow-2xl hover:bg-indigo-700 transition-all active:scale-95 flex items-center gap-3 disabled:opacity-50">
                    {savingTest ? <Loader2 size={24} className="animate-spin" /> : <Save size={24} />}
                    {savingTest ? 'SALVATAGGIO...' : 'SALVA PROGETTO'}
                  </button>
              </div>
          </div>
        </div>
      ) : (
        <>
            <div className="flex justify-between items-end mb-12">
                <div>
                    <button onClick={onNavigate} className="flex items-center gap-2 text-slate-500 mb-3 font-bold hover:text-slate-800"> <ArrowLeft size={20} /> Home </button>
                    <h1 className="text-5xl font-black text-slate-900 tracking-tighter">Pannello Leader</h1>
                </div>
                <div className="flex gap-4">
                    <button onClick={() => void onLogout()} className="rounded-3xl border-2 border-slate-100 bg-white px-6 py-4 font-black text-slate-500">ESCI</button>
                    <button onClick={() => setView('PANELISTS')} className="flex items-center gap-2 rounded-3xl border-2 border-slate-100 bg-white px-6 py-4 font-black text-indigo-600"><Users size={20} /> PANELISTI</button>
                    <button onClick={() => { resetForm(); setView('CREATE'); }} className="bg-indigo-600 px-8 py-4 text-white rounded-3xl font-black shadow-2xl flex items-center gap-2 hover:bg-indigo-700"> <Plus size={24} /> NUOVO TEST </button>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {tests.map(test => (
                    <div key={test.id} className="bg-white p-6 md:p-8 rounded-[40px] border border-slate-100 shadow-sm hover:shadow-xl transition-all">
                        <div className="flex justify-between items-start mb-6">
                            <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-[10px] font-black uppercase tracking-widest">{test.type}</span>
                            <button onClick={() => void onUpdateTest({...test, status: test.status === 'active' ? 'closed' : 'active'}).catch(error => alert(`Errore aggiornamento test: ${error instanceof Error ? error.message : 'errore inatteso'}`))} className={`flex items-center gap-2 text-[10px] font-black uppercase tracking-widest px-4 py-2 rounded-full transition-all ${test.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-red-50 text-red-600'}`}>
                                {test.status === 'active' ? <><Wifi size={14}/> APERTO</> : <><StopCircle size={14}/> CHIUSO</>}
                            </button>
                        </div>
                        <h3 className="text-2xl font-black text-slate-900 mb-6 min-h-14 leading-tight tracking-tighter break-words">{test.name}</h3>
                        <div className="grid grid-cols-4 gap-2 border-t-2 border-slate-50 pt-5">
                            <button
                                onClick={() => {
                                  setInviteTest(test);
                                  setInviteLink('');
                                  setPanelistUsername('');
                                  setInviteError(null);
                                  setShowInviteModal(true);
                                }}
                                className="flex h-11 w-full items-center justify-center rounded-xl text-indigo-600 transition-all hover:bg-indigo-50"
                                title="Invita o assegna panelista"
                                aria-label={`Invita o assegna panelista al test ${test.name}`}
                            >
                                <QrCode size={20}/>
                            </button>
                            <button 
                                onClick={() => {
                                    if (window.confirm(`Sei sicuro di voler eliminare definitivamente il test "${test.name}"? L'azione è irreversibile.`)) {
                                        void onDeleteTest(test.id).catch(error => alert(`Errore eliminazione test: ${error instanceof Error ? error.message : 'errore inatteso'}`));
                                    }
                                }} 
                                className="flex h-11 w-full items-center justify-center rounded-xl text-slate-400 transition-all hover:bg-red-50 hover:text-red-500"
                                title="Elimina Test"
                                aria-label={`Elimina il test ${test.name}`}
                            >
                                <Trash2 size={20}/>
                            </button>
                            <button onClick={() => { setSelectedTest(test); setView('DETAIL'); }} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-xl font-black text-indigo-600 transition-all hover:bg-indigo-50">
                                <BarChart2 size={20}/> ANALISI
                            </button>
                            <button onClick={() => handleResetResults(test)} className="flex h-11 w-full items-center justify-center rounded-xl text-amber-600 transition-all hover:bg-amber-50" title="Svuota Risposte" aria-label={`Svuota le risposte del test ${test.name}`}><RefreshCw size={20}/></button>
                            <button onClick={() => handleExportExcel(test)} className="flex h-11 w-full items-center justify-center rounded-xl text-emerald-600 transition-all hover:bg-emerald-50" title="Esporta risposte" aria-label={`Esporta le risposte del test ${test.name}`}><Download size={20}/></button>
                            <button onClick={() => handleDuplicateTest(test)} className="flex h-11 w-full items-center justify-center rounded-xl text-slate-500 transition-all hover:bg-indigo-50 hover:text-indigo-600" title="Duplica Test" aria-label={`Duplica il test ${test.name}`}><Copy size={20} /></button>
                            <button onClick={() => handleEditClick(test)} className="flex h-11 w-full items-center justify-center rounded-xl text-slate-500 transition-all hover:bg-indigo-50 hover:text-indigo-600" title="Modifica" aria-label={`Modifica il test ${test.name}`}><Pencil size={20}/></button>
                        </div>
                    </div>
                ))}
            </div>

            {view === 'DETAIL' && selectedTest && (
                <div className="mt-16 bg-white p-12 rounded-[50px] shadow-2xl border border-slate-100">
                    <div className="flex justify-between items-center mb-12">
                        <div>
                            <h2 className="text-4xl font-black text-slate-900 tracking-tighter">{selectedTest.name}</h2>
                        </div>
                        <button onClick={() => setView('LIST')} className="text-slate-400 hover:text-slate-900 font-black tracking-widest uppercase text-xs">Chiudi X</button>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
                        <div className="lg:col-span-2 h-[500px] bg-slate-50/50 rounded-[40px] p-8">
                            <ResponsiveContainer width="100%" height="100%">
                                <RadarChart cx="50%" cy="50%" outerRadius="80%" data={getChartData(selectedTest)}>
                                    <PolarGrid stroke="#e2e8f0" />
                                      <PolarAngleAxis dataKey="attribute" tick={{fill: '#64748b', fontSize: 12, fontWeight: 'bold'}} />
                                      <PolarRadiusAxis domain={[0, getMaxScale(selectedTest)]} />
                                    {selectedTest.config.products.map((p, idx) => (
                                        <Radar key={p.id} name={`${p.name} (${p.code})`} dataKey={p.name} stroke={getProductColor(idx)} fill={getProductColor(idx)} fillOpacity={0.2} strokeWidth={3} />
                                    ))}
                                    <Radar name="Target Riferimento" dataKey="Riferimento" stroke="#ef4444" strokeDasharray="5 5" fill="none" strokeWidth={2} />
                                    <Tooltip contentStyle={{borderRadius: '20px', border: 'none', boxShadow: '0 10px 30px rgba(0,0,0,0.1)'}} />
                                    <Legend />
                                </RadarChart>
                            </ResponsiveContainer>
                        </div>
                        <div className="bg-gradient-to-br from-indigo-50 to-white p-10 rounded-[40px] border border-indigo-100 flex flex-col h-full">
                            <h3 className="font-black text-indigo-900 text-xl mb-6 flex items-center gap-3"><Wand2 size={24} className="text-indigo-600" /> Gemini AI Report</h3>
                            <div className="flex-1 overflow-y-auto text-slate-700 text-sm whitespace-pre-line leading-relaxed scrollbar-thin scrollbar-thumb-indigo-200">
                                {aiAnalysis || "Avvia l'analisi per generare insight basati sui dati."}
                            </div>
                            <button onClick={() => handleAnalyze(selectedTest)} disabled={analysisLoading} className="w-full mt-8 py-5 bg-indigo-600 text-white rounded-3xl font-black shadow-2xl disabled:opacity-30 transition-all flex items-center justify-center gap-3"> {analysisLoading ? <Loader2 size={24} className="animate-spin" /> : <Wand2 size={24} />} ELABORA ANALISI </button>
                        </div>
                    </div>
                </div>
            )}
        </>
      )}
    </div>
  );
};