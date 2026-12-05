import { usePermissions } from "@/lib/access-control/use-permissions";
import { HrScreenAccess as WorkScreenAccess } from "@/components/hr-access";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { MyHoursPage } from "./my-hours-page";
import { TimesheetPage } from "./timesheet-page";
import { HoursReviewPage } from "./hours-review-page";

export type HoursTab = "mine" | "timesheet" | "review";
export function HoursHub({
  tab,
  onTabChange,
}: {
  tab: HoursTab;
  onTabChange: (tab: HoursTab) => void;
}) {
  const permissions = usePermissions();
  const canReview = permissions.canAny([
    "techprojects.time_entries.approve.workspace",
    "techprojects.timesheet.approve.workspace",
    "techprojects.time_entries.view.own",
  ]);
  const canTimesheet = permissions.canAny([
    "techprojects.timesheet.view.own",
    "techprojects.timesheet.view.team",
    "techprojects.timesheet.view.workspace",
    "techprojects.time_entries.view.own",
    "techprojects.time_entries.view.team",
    "techprojects.time_entries.view.workspace",
  ]);
  return (
    <WorkScreenAccess resources={["techprojects.time_entries", "techprojects.timesheet"]}>
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value as HoursTab)}
        className="min-w-0 space-y-4"
      >
        <TabsList className="h-auto max-w-full flex-wrap" aria-label="Área de horas">
          <TabsTrigger value="mine">Minhas horas</TabsTrigger>
          {canTimesheet && <TabsTrigger value="timesheet">Timesheet</TabsTrigger>}
          {canReview && <TabsTrigger value="review">Revisão de horas</TabsTrigger>}
        </TabsList>
        <TabsContent value="mine">
          <WorkScreenAccess resources={["techprojects.time_entries"]}>
            <MyHoursPage />
          </WorkScreenAccess>
        </TabsContent>
        <TabsContent value="timesheet">
          <WorkScreenAccess resources={["techprojects.timesheet", "techprojects.time_entries"]}>
            <TimesheetPage />
          </WorkScreenAccess>
        </TabsContent>
        <TabsContent value="review">
          {canReview ? (
            <HoursReviewPage />
          ) : (
            <p role="alert" className="text-sm text-muted-foreground">
              Sem acesso à revisão de horas.
            </p>
          )}
        </TabsContent>
      </Tabs>
    </WorkScreenAccess>
  );
}
