import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Check,
  ChevronLeft,
  FileText,
  Folder,
  FolderPlus,
  GitBranch,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react-native";
import {
  deleteProjectPath,
  formatFileList,
  listDir,
  readProjectFile,
  writeProjectFile,
  type PhoneFile,
} from "../lib/files";
import { githubRepos, type GitHubRepo } from "../lib/github";
import { useStore } from "../lib/store";
import type { Project } from "../lib/types";
import { errorText } from "../lib/util";
import { accentColor, colors, monoFont, radius } from "../theme";
import { SlideScreen } from "./SlideScreen";

/**
 * Projects on the phone: each project is a folder on this phone that the
 * assistant can read and write, and it can be linked to a GitHub repo so
 * files can go to GitHub without git or a terminal.
 */
export function ProjectsScreen() {
  const {
    state,
    projectsOpen,
    setProjectsOpen,
    createProject,
    updateProject,
    deleteProject,
    setActiveProject,
    notify,
    createSession,
    setMode,
  } = useStore();
  const insets = useSafeAreaInsets();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [path, setPath] = useState("");
  const [files, setFiles] = useState<PhoneFile[]>([]);
  const [fileError, setFileError] = useState("");
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoError, setRepoError] = useState("");
  const [editor, setEditor] = useState<{ path: string; content: string; isNew: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [newFile, setNewFile] = useState("");
  const settings = state.settings;
  const selected = state.projects.find((project) => project.id === selectedId) ?? null;
  const accent = accentColor(settings.accent);

  const refreshFiles = useCallback(
    (projectId: string, rel: string) => {
      try {
        setFiles(listDir(projectId, rel));
        setFileError("");
      } catch (error) {
        setFiles([]);
        setFileError(errorText(error));
      }
    },
    [],
  );

  useEffect(() => {
    if (selected) refreshFiles(selected.id, path);
  }, [selected, path, refreshFiles]);

  useEffect(() => {
    if (!projectsOpen) {
      setSelectedId(null);
      setNewOpen(false);
      setEditor(null);
      setRepos(null);
      setRepoError("");
      setPath("");
    }
  }, [projectsOpen]);

  if (!projectsOpen) return null;

  const startChat = (project: Project) => {
    setActiveProject(project.id);
    createSession();
    setMode("chat");
    setProjectsOpen(false);
    notify(`New chat in ${project.name}.`);
  };

  const makeProject = () => {
    const clean = name.trim();
    if (!clean) return;
    const id = createProject(clean, about.trim());
    setName("");
    setAbout("");
    setNewOpen(false);
    setSelectedId(id);
    setPath("");
  };

  const askDelete = (project: Project) => {
    Alert.alert(project.name, "Delete this project from the phone? Files stay on the computer if it is synced.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          deleteProject(project.id);
          setSelectedId(null);
        },
      },
    ]);
  };

  const loadRepos = async () => {
    if (!settings.githubToken) {
      setRepoError("Add a GitHub token in Settings → Integrations first.");
      return;
    }
    setRepoBusy(true);
    setRepoError("");
    try {
      setRepos(await githubRepos(settings.githubToken));
    } catch (error) {
      setRepoError(errorText(error));
    } finally {
      setRepoBusy(false);
    }
  };

  const openFile = async (project: Project, rel: string) => {
    try {
      const content = await readProjectFile(project.id, rel);
      setEditor({ path: rel, content, isNew: false });
    } catch (error) {
      notify(errorText(error));
    }
  };

  const openNewFile = () => {
    const clean = newFile.trim().replace(/^\/+/, "");
    if (!clean || !selected) return;
    setEditor({ path: clean, content: "", isNew: true });
    setNewFile("");
  };

  const saveEditor = async () => {
    if (!editor || !selected) return;
    setSaving(true);
    try {
      await writeProjectFile(selected.id, editor.path, editor.content);
      notify(`Saved ${editor.path}.`);
      setEditor(null);
      refreshFiles(selected.id, path);
    } catch (error) {
      notify(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  const askDeleteFile = (project: Project, row: PhoneFile) => {
    Alert.alert(row.name, `Delete ${row.path} from this project?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          try {
            deleteProjectPath(project.id, row.path);
            refreshFiles(project.id, path);
          } catch (error) {
            notify(errorText(error));
          }
        },
      },
    ]);
  };

  return (
    <SlideScreen>
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        {selected ? (
          <Pressable style={styles.iconBtn} onPress={() => setSelectedId(null)} hitSlop={8}>
            <ChevronLeft size={20} color={colors.text2} />
          </Pressable>
        ) : (
          <Pressable style={styles.iconBtn} onPress={() => setProjectsOpen(false)} hitSlop={8}>
            <X size={20} color={colors.text2} />
          </Pressable>
        )}
        <Text style={styles.headerTitle} numberOfLines={1}>
          {selected ? selected.name : "Projects"}
        </Text>
        {selected ? (
          <Pressable style={styles.iconBtn} onPress={() => askDelete(selected)} hitSlop={8}>
            <Trash2 size={17} color={colors.text3} />
          </Pressable>
        ) : (
          <Pressable style={styles.iconBtn} onPress={() => setNewOpen((value) => !value)} hitSlop={8}>
            <Plus size={19} color={colors.text2} />
          </Pressable>
        )}
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {!selected ? (
          <>
            {newOpen ? (
              <View style={styles.card}>
                <Text style={styles.label}>Project name</Text>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder="My app"
                  placeholderTextColor={colors.text3}
                  style={styles.input}
                  selectionColor={accent}
                />
                <Text style={styles.label}>What is it about? (optional)</Text>
                <TextInput
                  value={about}
                  onChangeText={setAbout}
                  placeholder="A short note for the assistant"
                  placeholderTextColor={colors.text3}
                  style={styles.input}
                  selectionColor={accent}
                />
                <Pressable style={[styles.primaryBtn, { backgroundColor: accent }]} onPress={makeProject}>
                  <Text style={styles.primaryText}>Create project</Text>
                </Pressable>
              </View>
            ) : null}

            {state.projects.length === 0 ? (
              <View style={styles.empty}>
                <FolderPlus size={26} color={colors.text3} />
                <Text style={styles.emptyTitle}>No projects yet</Text>
                <Text style={styles.emptyText}>
                  A project is a folder on this phone that the assistant can read and write. Link it to a
                  GitHub repo to push files there too. Tap + to make one.
                </Text>
              </View>
            ) : (
              state.projects.map((project) => (
                <Pressable
                  key={project.id}
                  style={({ pressed }) => [styles.projectRow, pressed && { backgroundColor: colors.raised2 }]}
                  onPress={() => {
                    setSelectedId(project.id);
                    setPath("");
                    setRepos(null);
                    setRepoError("");
                  }}
                >
                  <Folder size={18} color={project.id === state.activeProjectId ? accent : colors.text2} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.projectName} numberOfLines={1}>
                      {project.name}
                    </Text>
                    <Text style={styles.projectMeta} numberOfLines={1}>
                      {project.githubRepo ? `GitHub · ${project.githubRepo}` : project.description || "On this phone"}
                    </Text>
                  </View>
                  {project.id === state.activeProjectId ? <Check size={16} color={accent} /> : null}
                </Pressable>
              ))
            )}
          </>
        ) : (
          <>
            <View style={styles.actionRow}>
              <Pressable style={[styles.primaryBtn, styles.grow, { backgroundColor: accent, marginTop: 0 }]} onPress={() => startChat(selected)}>
                <Text style={styles.primaryText}>Chat in this project</Text>
              </Pressable>
              {selected.id !== state.activeProjectId ? (
                <Pressable
                  style={[styles.ghostBtn, { marginTop: 0 }]}
                  onPress={() => {
                    setActiveProject(selected.id);
                    notify(`${selected.name} is now the active project.`);
                  }}
                >
                  <Text style={styles.ghostText}>Set active</Text>
                </Pressable>
              ) : null}
            </View>
            {selected.description ? <Text style={styles.about}>{selected.description}</Text> : null}

            <Text style={styles.sectionTitle}>GitHub</Text>
            <View style={styles.card}>
              {selected.githubRepo ? (
                <View style={styles.repoHead}>
                  <GitBranch size={16} color={colors.text} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.repoName}>{selected.githubRepo}</Text>
                    <Text style={styles.repoMeta}>Branch: {selected.githubBranch || "default"}</Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      updateProject(selected.id, { githubRepo: undefined, githubBranch: undefined });
                      setRepos(null);
                    }}
                  >
                    <Text style={styles.linkDanger}>Unlink</Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={styles.help}>
                  Link a GitHub repo so the assistant can read and write files there with the github tool.
                </Text>
              )}
              {settings.githubToken ? (
                <Pressable style={styles.ghostBtn} onPress={() => void loadRepos()} disabled={repoBusy}>
                  {repoBusy ? <ActivityIndicator size="small" color={colors.text2} /> : <RefreshCw size={13} color={colors.text2} />}
                  <Text style={styles.ghostText}>{repos === null ? "Choose a GitHub repo" : "Refresh repos"}</Text>
                </Pressable>
              ) : (
                <Text style={styles.help}>Add a GitHub token in Settings → Integrations, then come back here.</Text>
              )}
              {repoError ? <Text style={styles.error}>{repoError}</Text> : null}
              {repos !== null ? (
                <View style={{ marginTop: 10 }}>
                  {repos.length === 0 ? <Text style={styles.help}>No repos found for this token.</Text> : null}
                  {repos.map((repo) => (
                    <Pressable
                      key={repo.full_name}
                      style={({ pressed }) => [styles.repoRow, pressed && { backgroundColor: colors.raised2 }]}
                      onPress={() => {
                        updateProject(selected.id, { githubRepo: repo.full_name, githubBranch: repo.default_branch });
                        setRepos(null);
                        notify(`Linked ${repo.full_name}.`);
                      }}
                    >
                      <Text style={styles.repoRowText} numberOfLines={1}>
                        {repo.full_name}
                      </Text>
                      <Text style={styles.repoMeta}>{repo.private ? "private" : "public"}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>

            <Text style={styles.sectionTitle}>Files</Text>
            <View style={styles.card}>
              <View style={styles.pathRow}>
                <Pressable
                  onPress={() => {
                    if (!path) return;
                    const parts = path.split("/");
                    parts.pop();
                    setPath(parts.join("/"));
                  }}
                >
                  <Text style={[styles.pathRoot, { color: path ? accent : colors.text3 }]}>
                    {selected.name}
                  </Text>
                </Pressable>
                {path ? (
                  <Text style={styles.pathRest} numberOfLines={1}>
                    /{path}
                  </Text>
                ) : null}
              </View>
              {fileError ? <Text style={styles.error}>{fileError}</Text> : null}
              {files.length === 0 && !fileError ? (
                <Text style={styles.help}>{formatFileList(selected.id, path, files)}</Text>
              ) : null}
              {files.map((row) =>
                row.kind === "dir" ? (
                  <Pressable
                    key={row.path}
                    style={({ pressed }) => [styles.fileRow, pressed && { backgroundColor: colors.raised2 }]}
                    onPress={() => setPath(row.path)}
                    onLongPress={() => askDeleteFile(selected, row)}
                  >
                    <Folder size={15} color={colors.text2} />
                    <Text style={styles.fileName} numberOfLines={1}>
                      {row.name}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    key={row.path}
                    style={({ pressed }) => [styles.fileRow, pressed && { backgroundColor: colors.raised2 }]}
                    onPress={() => void openFile(selected, row.path)}
                    onLongPress={() => askDeleteFile(selected, row)}
                  >
                    <FileText size={15} color={colors.text2} />
                    <Text style={styles.fileName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.fileSize}>{row.size !== undefined ? `${row.size} B` : ""}</Text>
                  </Pressable>
                ),
              )}
              <View style={styles.newFileRow}>
                <TextInput
                  value={newFile}
                  onChangeText={setNewFile}
                  placeholder="notes/todo.md"
                  placeholderTextColor={colors.text3}
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  selectionColor={accent}
                  onSubmitEditing={openNewFile}
                />
                <Pressable style={styles.ghostBtn} onPress={openNewFile}>
                  <Plus size={14} color={colors.text2} />
                  <Text style={styles.ghostText}>New file</Text>
                </Pressable>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <Modal visible={Boolean(editor)} animationType="slide" onRequestClose={() => setEditor(null)}>
        <View style={[styles.editorRoot, { paddingTop: insets.top }]}>
          <View style={styles.header}>
            <Pressable style={styles.iconBtn} onPress={() => setEditor(null)} hitSlop={8}>
              <X size={20} color={colors.text2} />
            </Pressable>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {editor?.path ?? ""}
            </Text>
            <Pressable style={styles.iconBtn} onPress={() => void saveEditor()} disabled={saving} hitSlop={8}>
              {saving ? <ActivityIndicator size="small" color={colors.text2} /> : <Check size={20} color={accent} />}
            </Pressable>
          </View>
          <TextInput
            value={editor?.content ?? ""}
            onChangeText={(value) => setEditor((prev) => (prev ? { ...prev, content: value } : prev))}
            style={styles.editorInput}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            textAlignVertical="top"
            selectionColor={accent}
          />
        </View>
      </Modal>
    </View>
    </SlideScreen>
  );
}

const styles = StyleSheet.create({
  root: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg, zIndex: 25 },
  header: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    gap: 6,
  },
  headerTitle: { flex: 1, color: colors.text, fontSize: 15.5, fontWeight: "600" },
  iconBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 9 },
  content: { paddingHorizontal: 14, paddingTop: 14, width: "100%", maxWidth: 640, alignSelf: "center" },
  card: {
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    padding: 12,
    marginBottom: 14,
  },
  label: { color: colors.text2, fontSize: 12.5, fontWeight: "500", marginBottom: 6, marginTop: 8 },
  input: {
    backgroundColor: "#151516",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    color: colors.text,
    fontSize: 13.5,
    marginBottom: 4,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 11,
    paddingHorizontal: 16,
    paddingVertical: 11,
    marginTop: 12,
  },
  primaryText: { color: colors.accentInk, fontSize: 13.5, fontWeight: "600" },
  ghostBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 10,
  },
  ghostText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  actionRow: { flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 10 },
  grow: { flex: 1 },
  about: { color: colors.text3, fontSize: 12.5, lineHeight: 18, marginBottom: 12 },
  empty: { alignItems: "center", paddingHorizontal: 24, paddingTop: 40, gap: 8 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: "600", marginTop: 6 },
  emptyText: { color: colors.text3, fontSize: 13, lineHeight: 19, textAlign: "center" },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 8,
    backgroundColor: colors.raised,
  },
  projectName: { color: colors.text, fontSize: 14.5, fontWeight: "500" },
  projectMeta: { color: colors.text3, fontSize: 11.5, marginTop: 2 },
  sectionTitle: {
    color: colors.text4,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    textTransform: "uppercase",
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  help: { color: colors.text3, fontSize: 12, lineHeight: 17.5 },
  error: { color: colors.err, fontSize: 12, lineHeight: 17, marginTop: 8 },
  repoHead: { flexDirection: "row", alignItems: "center", gap: 9 },
  repoName: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  repoMeta: { color: colors.text3, fontSize: 11.5 },
  linkDanger: { color: colors.err, fontSize: 12.5, fontWeight: "500" },
  repoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 9,
    borderRadius: 9,
  },
  repoRowText: { flex: 1, color: colors.text2, fontSize: 13 },
  pathRow: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  pathRoot: { fontSize: 13, fontWeight: "600" },
  pathRest: { color: colors.text3, fontSize: 12.5, marginLeft: 2, flexShrink: 1 },
  fileRow: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 9, paddingHorizontal: 4, borderRadius: 8 },
  fileName: { flex: 1, color: colors.text2, fontSize: 13.5 },
  fileSize: { color: colors.text4, fontSize: 11 },
  newFileRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  editorRoot: { flex: 1, backgroundColor: colors.bg },
  editorInput: {
    flex: 1,
    color: colors.text,
    fontSize: 13.5,
    lineHeight: 20,
    fontFamily: monoFont,
    padding: 14,
  },
});
