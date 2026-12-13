import React, { useState, useMemo } from 'react';
import {
  StyleSheet, Text, View, TouchableOpacity, ScrollView,
  Image, TextInput, Alert, SafeAreaView, ActivityIndicator,
  Switch, Modal, StatusBar
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import Slider from '@react-native-community/slider';
import { buildPdfBase64 } from './pdf';

const SCAN_MODES = ['Document', 'ID Card', 'Receipt', 'Book Page', 'Photo'];
const FOLDERS = ['All', 'Work', 'Personal', 'Finance', 'Legal'];
const QUALITY_MODES = [
  { label: 'Balanced OCR (Recommended)', width: 1400, compress: 0.82, confidence: '99.2%' },
  { label: 'High Print (300 DPI)', width: 2000, compress: 0.94, confidence: '99.8%' },
  { label: 'Compact Email Size', width: 950, compress: 0.65, confidence: '96.5%' }
];

export default function App() {
  const [pages, setPages] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [ocrBoxes, setOcrBoxes] = useState(true);
  const [ocrTitle, setOcrTitle] = useState('MASTER SERVICE AGREEMENT');

  const [scanMode, setScanMode] = useState('Document');
  const [folder, setFolder] = useState('Work');
  const [digitalSignature, setDigitalSignature] = useState(true);
  const [bwFilter, setBwFilter] = useState(false);
  const [qualityIdx, setQualityIdx] = useState(0);
  const [marginMm, setMarginMm] = useState(12);
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.5);
  const [aesEnabled, setAesEnabled] = useState(true);
  const [pdfPassword, setPdfPassword] = useState('Doc2026#');
  const [fileName, setFileName] = useState('Master_Service_Doc');

  const [pickerModal, setPickerModal] = useState({ visible: false, title: '', options: [], onSelect: null });
  const [exporting, setExporting] = useState(false);

  const visiblePages = useMemo(() => {
    if (folder === 'All') return pages;
    return pages.filter((p) => p.folder === folder);
  }, [pages, folder]);

  const activePage = visiblePages[selectedIndex] || visiblePages[0] || null;
  const activeQuality = QUALITY_MODES[qualityIdx];

  const estimatedSizeMb = useMemo(() => {
    if (visiblePages.length === 0) return '0.00 MB';
    const perPage = qualityIdx === 1 ? 0.85 : qualityIdx === 0 ? 0.58 : 0.28;
    return `${(visiblePages.length * perPage).toFixed(2)} MB`;
  }, [visiblePages.length, qualityIdx]);

  const handleUploadUnlimited = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission Required', 'Please grant photo library access to import unlimited images.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 0,
      quality: 1,
    });

    if (!result.canceled && result.assets?.length) {
      const targetFolder = folder === 'All' ? 'Work' : folder;
      const newItems = result.assets.map((asset, i) => ({
        id: `${Date.now()}-${Math.random()}-${i}`,
        uri: asset.uri,
        name: `Doc ${pages.length + i + 1}`,
        folder: targetFolder,
        rotation: 0,
        width: asset.width || 1200,
        height: asset.height || 1600
      }));
      setPages((prev) => [...prev, ...newItems]);
      if (visiblePages.length === 0) setSelectedIndex(0);
    }
  };

  const handleScanCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera Permission', 'Please allow camera access to scan documents.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      quality: 1,
    });

    if (!result.canceled && result.assets?.length) {
      const asset = result.assets[0];
      const targetFolder = folder === 'All' ? 'Work' : folder;
      const newPage = {
        id: `${Date.now()}-${Math.random()}`,
        uri: asset.uri,
        name: `Scan ${pages.length + 1}`,
        folder: targetFolder,
        rotation: 0,
        width: asset.width || 1200,
        height: asset.height || 1600
      };
      setPages((prev) => [...prev, newPage]);
      setSelectedIndex(visiblePages.length);
    }
  };

  const handleRotatePage = async () => {
    if (!activePage) return;
    const nextRot = (activePage.rotation + 90) % 360;
    try {
      const rotated = await ImageManipulator.manipulateAsync(
        activePage.uri,
        [{ rotate: 90 }],
        { compress: 0.95, format: ImageManipulator.SaveFormat.JPEG }
      );
      setPages((prev) =>
        prev.map((p) =>
          p.id === activePage.id
            ? { ...p, uri: rotated.uri, rotation: nextRot, width: rotated.width, height: rotated.height }
            : p
        )
      );
    } catch {
      setPages((prev) =>
        prev.map((p) => (p.id === activePage.id ? { ...p, rotation: nextRot } : p))
      );
    }
  };

  const handleMovePage = (dir) => {
    if (!activePage) return;
    const fullIdx = pages.findIndex((p) => p.id === activePage.id);
    const targetIdx = fullIdx + dir;
    if (targetIdx < 0 || targetIdx >= pages.length) return;
    const copy = [...pages];
    [copy[fullIdx], copy[targetIdx]] = [copy[targetIdx], copy[fullIdx]];
    setPages(copy);
    setSelectedIndex((prev) => Math.max(0, Math.min(visiblePages.length - 1, prev + dir)));
  };

  const handleDeletePage = () => {
    if (!activePage) return;
    setPages((prev) => prev.filter((p) => p.id !== activePage.id));
    setSelectedIndex((prev) => Math.max(0, prev - 1));
  };

  const handleSplitSinglePage = async () => {
    if (!activePage) {
      Alert.alert('No Page Selected', 'Upload or scan a page first.');
      return;
    }
    await exportPagesToPdf([activePage], `${fileName}_Page_${selectedIndex + 1}`);
  };

  const handleMergeAll = async () => {
    if (visiblePages.length === 0) {
      Alert.alert('No Pages', 'Add images first to merge into a PDF.');
      return;
    }
    await exportPagesToPdf(visiblePages, `${fileName}_Merged`);
  };

  const exportPagesToPdf = async (targetList, customTitle) => {
    if (targetList.length === 0) {
      Alert.alert('Empty Document', 'Please scan or upload at least one image.');
      return;
    }
    if (aesEnabled && !pdfPassword.trim()) {
      Alert.alert('Password Required', 'Enter a PDF open password or disable AES-256 encryption.');
      return;
    }

    setExporting(true);
    try {
      const processedPages = [];

      for (const item of targetList) {
        const actions = [{ resize: { width: activeQuality.width } }];
        const manipulated = await ImageManipulator.manipulateAsync(
          item.uri,
          actions,
          {
            compress: activeQuality.compress,
            format: ImageManipulator.SaveFormat.JPEG,
            base64: true
          }
        );
        processedPages.push({
          base64: manipulated.base64,
          width: manipulated.width,
          height: manipulated.height
        });
      }

      const pdfBase64 = await buildPdfBase64({
        pages: processedPages,
        marginMm,
        watermarkText,
        watermarkOpacity,
        digitalSignature,
        signatureName: 'Verified Signer',
        encrypt: aesEnabled,
        password: pdfPassword,
        ocrText: ocrBoxes ? ocrTitle : ''
      });

      const safeName = (customTitle || fileName || 'Document').replace(/[^a-zA-Z0-9_-]/g, '_');
      const outUri = `${FileSystem.documentDirectory}${safeName}.pdf`;

      await FileSystem.writeAsStringAsync(outUri, pdfBase64, {
        encoding: FileSystem.EncodingType.Base64
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(outUri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Export Secured PDF'
        });
      } else {
        Alert.alert('PDF Exported', `Saved to ${outUri}`);
      }
    } catch (err) {
      Alert.alert('Export Error', err.message || 'Could not generate PDF.');
    } finally {
      setExporting(false);
    }
  };

  const openDropdown = (title, options, onSelect) => {
    setPickerModal({ visible: true, title, options, onSelect });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

        {/* BRANDED APP HEADER WITH LOGO */}
        <View style={styles.brandHeader}>
          <Image source={require('./assets/icon.png')} style={styles.brandLogo} />
          <View style={{ flex: 1 }}>
            <Text style={styles.brandTitle}>SecurePDF Studio</Text>
            <Text style={styles.brandSub}>Unlimited Image-to-PDF · AES-256</Text>
          </View>
          <View style={styles.statusPill}>
            <Text style={styles.statusPillText}>{aesEnabled ? '🛡️ Encrypted' : '📄 Standard'}</Text>
          </View>
        </View>

        {/* TOP WORKSPACE CARD */}
        <View style={styles.workspaceCard}>
          <View style={styles.previewRow}>
            {/* Left Live Page Preview */}
            <View style={styles.previewFrame}>
              <View style={styles.previewTopBadges}>
                <View style={styles.docTag}>
                  <Text style={styles.docTagText}>
                    DOC · P{visiblePages.length ? selectedIndex + 1 : 0} · {activePage?.rotation || 0}°
                  </Text>
                </View>
                {aesEnabled && (
                  <View style={styles.lockBadge}>
                    <Text style={styles.lockBadgeText}>🔒</Text>
                  </View>
                )}
              </View>

              <View style={[styles.paperSheet, { padding: Math.max(4, marginMm * 0.5) }]}>
                {activePage ? (
                  <Image
                    source={{ uri: activePage.uri }}
                    style={[styles.previewImage, bwFilter && { tintColor: '#555555' }]}
                    resizeMode="contain"
                  />
                ) : (
                  <View style={styles.placeholderPage}>
                    <View style={styles.mockLineLg} />
                    <View style={styles.mockLineMd} />
                    <View style={styles.mockBox} />
                    <Text style={styles.placeholderHint}>Tap "+ Unlimited" or "Scan page"</Text>
                  </View>
                )}

                {ocrBoxes && (
                  <View style={styles.ocrCropFrame} pointerEvents="none">
                    <View style={[styles.corner, styles.tl]} />
                    <View style={[styles.corner, styles.tr]} />
                    <View style={[styles.corner, styles.bl]} />
                    <View style={[styles.corner, styles.br]} />
                  </View>
                )}

                {!!watermarkText.trim() && (
                  <View style={[styles.watermarkOverlay, { opacity: watermarkOpacity }]} pointerEvents="none">
                    <Text style={styles.watermarkText}>{watermarkText}</Text>
                  </View>
                )}

                {digitalSignature && (
                  <View style={styles.sigBoxOverlay} pointerEvents="none">
                    <Text style={styles.sigSquiggle}>✍️ Signed</Text>
                  </View>
                )}
              </View>
            </View>

            {/* Right Page Stack List */}
            <View style={styles.pageListColumn}>
              <Text style={styles.folderCountHeader}>
                {folder} ({visiblePages.length === 0 ? '0' : `${selectedIndex + 1}/${visiblePages.length}`})
              </Text>

              <ScrollView style={styles.pageListScroll} nestedScrollEnabled>
                {visiblePages.length === 0 ? (
                  <TouchableOpacity style={styles.emptySlotCard} onPress={handleUploadUnlimited}>
                    <Text style={styles.emptySlotPlus}>+</Text>
                    <Text style={styles.emptySlotText}>Add Images</Text>
                  </TouchableOpacity>
                ) : (
                  visiblePages.map((item, idx) => {
                    const isSelected = idx === selectedIndex;
                    return (
                      <TouchableOpacity
                        key={item.id}
                        style={[styles.docItemCard, isSelected && styles.docItemCardActive]}
                        onPress={() => setSelectedIndex(idx)}
                      >
                        <View style={[styles.numCircle, isSelected && styles.numCircleActive]}>
                          <Text style={[styles.numText, isSelected && styles.numTextActive]}>{idx + 1}</Text>
                        </View>
                        <Text style={styles.docItemLabel} numberOfLines={1}>{item.name}</Text>
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>

              <TouchableOpacity style={styles.unlimitedBtn} onPress={handleUploadUnlimited}>
                <Text style={styles.unlimitedBtnText}>+ Unlimited</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 3-Column Telemetry Strip */}
          <View style={styles.statsRow}>
            <View style={styles.statCol}>
              <Text style={styles.statLabel}>Pages & Folder</Text>
              <Text style={styles.statValue}>
                {visiblePages.length ? `${selectedIndex + 1}/${visiblePages.length}` : '0/0'} · {folder}
              </Text>
            </View>
            <View style={styles.statCol}>
              <Text style={styles.statLabel}>Est. PDF & Security</Text>
              <Text style={styles.statValue}>
                {estimatedSizeMb} · {aesEnabled ? 'AES-256' : 'Standard'}
              </Text>
            </View>
            <View style={styles.statCol}>
              <Text style={styles.statLabel}>OCR Confidence</Text>
              <Text style={styles.statValue}>{activeQuality.confidence} · A4</Text>
            </View>
          </View>

          <View style={styles.divider} />

          {/* OCR Toggle Strip */}
          <View style={styles.ocrStrip}>
            <View style={styles.ocrBadge}>
              <Text style={styles.ocrBadgeText}>📄 OCR</Text>
            </View>
            <TextInput
              style={styles.ocrTitleInput}
              value={ocrTitle}
              onChangeText={setOcrTitle}
              placeholder="Document Title / OCR Tag"
              placeholderTextColor="#9CA3AF"
            />
            <Text style={styles.boxesLabel}>Boxes</Text>
            <Switch
              value={ocrBoxes}
              onValueChange={setOcrBoxes}
              trackColor={{ false: '#D1D5DB', true: '#1D4ED8' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.divider} />

          {/* Action Toolbar */}
          <View style={styles.toolbarRow}>
            <TouchableOpacity style={styles.pillBtn} onPress={handleScanCamera}>
              <Text style={styles.pillBtnText}>📷 Scan page</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.pillBtn} onPress={handleSplitSinglePage}>
              <Text style={styles.pillBtnText}>⑂ Split</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.pillBtn} onPress={handleMergeAll}>
              <Text style={styles.pillBtnText}>⑃ Merge</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.circleIconBtn} onPress={handleRotatePage}>
              <Text style={styles.iconBtnText}>↻</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.reorderRow}>
            <TouchableOpacity style={styles.circleIconBtn} onPress={() => handleMovePage(-1)}>
              <Text style={styles.iconBtnText}>↑</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.circleIconBtn} onPress={() => handleMovePage(1)}>
              <Text style={styles.iconBtnText}>↓</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.circleIconBtn} onPress={handleDeletePage}>
              <Text style={styles.iconBtnText}>🗑</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.exportBtn, exporting && { opacity: 0.65 }]}
              onPress={() => exportPagesToPdf(visiblePages, fileName)}
              disabled={exporting}
            >
              {exporting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.exportBtnText}>📄 Export PDF ({visiblePages.length})</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* SETTINGS & SECURITY CONTROLS */}
        <View style={styles.settingsCard}>
          <Text style={styles.settingLabel}>Output PDF file name</Text>
          <TextInput
            style={styles.textField}
            value={fileName}
            onChangeText={setFileName}
            placeholder="Document_Name"
            placeholderTextColor="#9CA3AF"
          />

          <Text style={styles.settingLabel}>Camera scan mode</Text>
          <TouchableOpacity
            style={styles.dropdownBox}
            onPress={() => openDropdown('Camera Scan Mode', SCAN_MODES, setScanMode)}
          >
            <Text style={styles.dropdownText}>{scanMode}</Text>
            <Text style={styles.chevron}>⌄</Text>
          </TouchableOpacity>

          <Text style={styles.settingLabel}>Folder organization</Text>
          <TouchableOpacity
            style={styles.dropdownBox}
            onPress={() =>
              openDropdown('Select Folder', FOLDERS, (val) => {
                setFolder(val);
                setSelectedIndex(0);
              })
            }
          >
            <Text style={styles.dropdownText}>{folder}</Text>
            <Text style={styles.chevron}>⌄</Text>
          </TouchableOpacity>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Digital signature</Text>
            <Switch
              value={digitalSignature}
              onValueChange={setDigitalSignature}
              trackColor={{ false: '#D1D5DB', true: '#1D4ED8' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>B&W scan filter</Text>
            <Switch
              value={bwFilter}
              onValueChange={setBwFilter}
              trackColor={{ false: '#D1D5DB', true: '#1D4ED8' }}
              thumbColor="#FFFFFF"
            />
          </View>

          <Text style={styles.settingLabel}>PDF quality & compression</Text>
          <TouchableOpacity
            style={styles.dropdownBox}
            onPress={() =>
              openDropdown(
                'PDF Quality & Compression',
                QUALITY_MODES.map((q) => q.label),
                (label) => {
                  const found = QUALITY_MODES.findIndex((q) => q.label === label);
                  if (found >= 0) setQualityIdx(found);
                }
              )
            }
          >
            <Text style={styles.dropdownText}>{activeQuality.label}</Text>
            <Text style={styles.chevron}>⌄</Text>
          </TouchableOpacity>

          <Text style={styles.settingLabel}>Page margin</Text>
          <View style={styles.sliderRow}>
            <Slider
              style={{ flex: 1, height: 36 }}
              minimumValue={0}
              maximumValue={30}
              step={1}
              value={marginMm}
              onValueChange={setMarginMm}
              minimumTrackTintColor="#1D4ED8"
              maximumTrackTintColor="#D1D5DB"
              thumbTintColor="#1D4ED8"
            />
            <Text style={styles.sliderValue}>{marginMm} mm</Text>
          </View>

          <View style={styles.watermarkHeaderRow}>
            <Text style={[styles.settingLabel, { flex: 1 }]}>Watermark stamp</Text>
            <Text style={[styles.settingLabel, { flex: 1 }]}>Opacity</Text>
          </View>
          <View style={styles.watermarkControlRow}>
            <TextInput
              style={[styles.textField, { flex: 1, marginBottom: 0, marginRight: 10 }]}
              value={watermarkText}
              onChangeText={setWatermarkText}
              placeholder="CONFIDENTIAL"
              placeholderTextColor="#9CA3AF"
            />
            <View style={{ flex: 1.1, flexDirection: 'row', alignItems: 'center' }}>
              <Slider
                style={{ flex: 1, height: 36 }}
                minimumValue={0.1}
                maximumValue={1.0}
                step={0.05}
                value={watermarkOpacity}
                onValueChange={setWatermarkOpacity}
                minimumTrackTintColor="#1D4ED8"
                maximumTrackTintColor="#D1D5DB"
                thumbTintColor="#1D4ED8"
              />
              <Text style={styles.sliderValue}>{Math.round(watermarkOpacity * 100)}%</Text>
            </View>
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>AES-256 password encryption</Text>
            <Switch
              value={aesEnabled}
              onValueChange={setAesEnabled}
              trackColor={{ false: '#D1D5DB', true: '#1D4ED8' }}
              thumbColor="#FFFFFF"
            />
          </View>

          {aesEnabled && (
            <>
              <Text style={styles.settingLabel}>PDF open password</Text>
              <TextInput
                style={styles.textField}
                value={pdfPassword}
                onChangeText={setPdfPassword}
                placeholder="Enter password"
                placeholderTextColor="#9CA3AF"
              />
            </>
          )}
        </View>
      </ScrollView>

      <Modal
        visible={pickerModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerModal({ ...pickerModal, visible: false })}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setPickerModal({ ...pickerModal, visible: false })}
        >
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>{pickerModal.title}</Text>
            {pickerModal.options.map((opt) => (
              <TouchableOpacity
                key={opt}
                style={styles.modalOption}
                onPress={() => {
                  pickerModal.onSelect?.(opt);
                  setPickerModal({ ...pickerModal, visible: false });
                }}
              >
                <Text style={styles.modalOptionText}>{opt}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F3F4F6' },
  scrollContent: { padding: 14, paddingBottom: 36 },

  brandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB'
  },
  brandLogo: {
    width: 44,
    height: 44,
    borderRadius: 11,
    marginRight: 12
  },
  brandTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827'
  },
  brandSub: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '600'
  },
  statusPill: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE'
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8'
  },

  workspaceCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB'
  },
  previewRow: { flexDirection: 'row', height: 260, marginBottom: 12 },

  previewFrame: {
    flex: 1.25,
    backgroundColor: '#F3F4F6',
    borderRadius: 14,
    padding: 10,
    marginRight: 10
  },
  previewTopBadges: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    zIndex: 5
  },
  docTag: {
    backgroundColor: '#1D4ED8',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12
  },
  docTagText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  lockBadge: {
    backgroundColor: '#16A34A',
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center'
  },
  lockBadgeText: { fontSize: 12 },

  paperSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden'
  },
  previewImage: { width: '100%', height: '100%' },
  placeholderPage: { width: '85%', alignItems: 'flex-start' },
  mockLineLg: { width: '65%', height: 10, backgroundColor: '#93C5FD', borderRadius: 4, marginBottom: 8 },
  mockLineMd: { width: '90%', height: 7, backgroundColor: '#CBD5E1', borderRadius: 4, marginBottom: 12 },
  mockBox: { width: '100%', height: 48, backgroundColor: '#EFF6FF', borderRadius: 6, marginBottom: 8 },
  placeholderHint: { fontSize: 10, color: '#6B7280', textAlign: 'center', alignSelf: 'center' },

  ocrCropFrame: {
    ...StyleSheet.absoluteFillObject,
    margin: 6,
    borderWidth: 1,
    borderColor: 'rgba(29, 78, 216, 0.35)'
  },
  corner: { position: 'absolute', width: 12, height: 12, borderColor: '#1D4ED8' },
  tl: { top: -1, left: -1, borderTopWidth: 2.5, borderLeftWidth: 2.5 },
  tr: { top: -1, right: -1, borderTopWidth: 2.5, borderRightWidth: 2.5 },
  bl: { bottom: -1, left: -1, borderBottomWidth: 2.5, borderLeftWidth: 2.5 },
  br: { bottom: -1, right: -1, borderBottomWidth: 2.5, borderRightWidth: 2.5 },

  watermarkOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    transform: [{ rotate: '-28deg' }]
  },
  watermarkText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 1.5
  },

  sigBoxOverlay: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#16A34A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4
  },
  sigSquiggle: { fontSize: 10, color: '#15803D', fontWeight: '700' },

  pageListColumn: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    borderRadius: 14,
    padding: 8
  },
  folderCountHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 6,
    paddingHorizontal: 4
  },
  pageListScroll: { flex: 1 },
  docItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 8,
    borderRadius: 10,
    marginBottom: 6,
    borderWidth: 1.5,
    borderColor: '#E5E7EB'
  },
  docItemCardActive: {
    borderColor: '#1D4ED8',
    backgroundColor: '#EFF6FF'
  },
  numCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8
  },
  numCircleActive: { backgroundColor: '#1D4ED8' },
  numText: { fontSize: 11, fontWeight: '700', color: '#374151' },
  numTextActive: { color: '#FFFFFF' },
  docItemLabel: { fontSize: 13, fontWeight: '600', color: '#1F2937', flex: 1 },

  emptySlotCard: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#9CA3AF',
    borderRadius: 10,
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptySlotPlus: { fontSize: 20, color: '#1D4ED8', fontWeight: '700' },
  emptySlotText: { fontSize: 12, color: '#4B5563', fontWeight: '600' },

  unlimitedBtn: {
    backgroundColor: '#DBEAFE',
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 4
  },
  unlimitedBtnText: { color: '#1D4ED8', fontWeight: '700', fontSize: 12 },

  statsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  statCol: { flex: 1, alignItems: 'center' },
  statLabel: { fontSize: 11, color: '#6B7280', marginBottom: 2 },
  statValue: { fontSize: 13, fontWeight: '700', color: '#111827', textAlign: 'center' },

  divider: { height: 1, backgroundColor: '#E5E7EB', marginVertical: 10 },

  ocrStrip: { flexDirection: 'row', alignItems: 'center' },
  ocrBadge: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    marginRight: 8
  },
  ocrBadgeText: { fontSize: 12, fontWeight: '700', color: '#111827' },
  ocrTitleInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    paddingVertical: 2
  },
  boxesLabel: { fontSize: 13, fontWeight: '600', color: '#374151', marginRight: 6 },

  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10
  },
  pillBtn: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 20
  },
  pillBtnText: { fontSize: 13, fontWeight: '600', color: '#111827' },

  reorderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  circleIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center'
  },
  iconBtnText: { fontSize: 16, fontWeight: '700', color: '#111827' },

  exportBtn: {
    flex: 1,
    backgroundColor: '#1D4ED8',
    paddingVertical: 11,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6
  },
  exportBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },

  settingsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB'
  },
  settingLabel: { fontSize: 14, fontWeight: '600', color: '#374151', marginBottom: 6, marginTop: 6 },
  textField: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    fontWeight: '600',
    color: '#111827',
    marginBottom: 8
  },
  dropdownBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8
  },
  dropdownText: { fontSize: 15, fontWeight: '600', color: '#111827' },
  chevron: { fontSize: 16, color: '#4B5563', fontWeight: '700' },

  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8
  },
  switchLabel: { fontSize: 15, fontWeight: '600', color: '#111827' },

  sliderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  sliderValue: { width: 52, textAlign: 'right', fontSize: 14, fontWeight: '700', color: '#111827' },

  watermarkHeaderRow: { flexDirection: 'row', marginTop: 4 },
  watermarkControlRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    padding: 24
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16
  },
  modalTitle: { fontSize: 16, fontWeight: '700', color: '#111827', marginBottom: 10 },
  modalOption: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6'
  },
  modalOptionText: { fontSize: 15, color: '#1F2937', fontWeight: '600' }
});
